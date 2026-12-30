package main

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"log"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"war-room/backend/pkg/config"
	"war-room/backend/pkg/database"
	"war-room/backend/pkg/repository"
	"war-room/backend/pkg/service"
)

// syncBuffer is a log destination that server goroutines and the test can
// share safely.
type syncBuffer struct {
	mu     sync.Mutex
	buffer bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buffer.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buffer.String()
}

// captureLogs routes the default logger into the returned buffer until the
// test ends.
func captureLogs(t *testing.T) *syncBuffer {
	t.Helper()
	previous, previousWriter, previousFlags := slog.Default(), log.Writer(), log.Flags()
	logs := &syncBuffer{}
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	t.Cleanup(func() {
		slog.SetDefault(previous)
		log.SetOutput(previousWriter)
		log.SetFlags(previousFlags)
	})
	return logs
}

// useDataDirectory points the server configuration at a fresh data folder.
func useDataDirectory(t *testing.T) string {
	t.Helper()
	dataDir := t.TempDir()
	t.Setenv("WARROOM_DATA_DIR", dataDir)
	return dataDir
}

func openTestDatabase(t *testing.T) (*sql.DB, *config.Config) {
	t.Helper()
	useDataDirectory(t)
	cfg := config.Load()
	db, err := database.InitDB(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db, cfg
}

func requireLogged(t *testing.T, logs *syncBuffer, wants ...string) {
	t.Helper()
	for _, want := range wants {
		if !strings.Contains(logs.String(), want) {
			t.Fatalf("log is missing %q:\n%s", want, logs.String())
		}
	}
}

func TestRemoveStaleGoogleDriveFile(t *testing.T) {
	tests := []struct {
		name    string
		prepare func(t *testing.T, path string)
		want    string
		removed bool
	}{
		{
			name:    "no leftover file",
			prepare: func(*testing.T, string) {},
		},
		{
			name: "leftover credential file",
			prepare: func(t *testing.T, path string) {
				if err := os.WriteFile(path, []byte(`{"refresh_token":"x"}`), 0o600); err != nil {
					t.Fatal(err)
				}
			},
			want:    "removed pre-multi-user google drive credential file",
			removed: true,
		},
		{
			name: "file that cannot be removed",
			prepare: func(t *testing.T, path string) {
				if err := os.MkdirAll(filepath.Join(path, "child"), 0o700); err != nil {
					t.Fatal(err)
				}
			},
			want: "could not remove stale google drive credential file",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			logs := captureLogs(t)
			dataDir := t.TempDir()
			path := filepath.Join(dataDir, "google-drive.json")
			test.prepare(t, path)

			removeStaleGoogleDriveFile(&config.Config{DataDir: dataDir})

			if test.want == "" && logs.String() != "" {
				t.Fatalf("unexpected log output:\n%s", logs.String())
			}
			if test.want != "" {
				requireLogged(t, logs, test.want)
			}
			if _, err := os.Stat(path); test.removed && !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("credential file still exists: %v", err)
			}
		})
	}
}

func TestLogGoogleConfigurationIssues(t *testing.T) {
	const key = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="
	tests := []struct {
		name string
		cfg  *config.Config
		want string
	}{
		{"nothing configured", &config.Config{}, "GOOGLE_CLIENT_ID is not set; GOOGLE_CLIENT_SECRET is not set"},
		{"fully configured", &config.Config{
			GoogleClientID: "id", GoogleClientSecret: "secret", GoogleBackupEncryptionKey: key, AuthTokenEncryptionKey: key,
		}, ""},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			logs := captureLogs(t)
			logGoogleConfigurationIssues(service.NewDriveBackupService(nil, test.cfg, nil))
			if test.want == "" {
				if logs.String() != "" {
					t.Fatalf("unexpected log output:\n%s", logs.String())
				}
				return
			}
			requireLogged(t, logs, "google sign-in is not configured", test.want)
		})
	}
}

func TestNewHTTPServerUsesTheConfiguredAddress(t *testing.T) {
	handler := http.NotFoundHandler()
	srv := newHTTPServer(&config.Config{Host: "127.0.0.1", Port: 4321}, handler)
	if srv.Addr != "127.0.0.1:4321" || srv.ReadHeaderTimeout != 10*time.Second || srv.IdleTimeout != 120*time.Second {
		t.Fatalf("server = addr %q, header timeout %v, idle timeout %v", srv.Addr, srv.ReadHeaderTimeout, srv.IdleTimeout)
	}
	if srv.ReadTimeout != 0 || srv.WriteTimeout != 0 {
		t.Fatalf("whole-request timeouts must stay unset, got read %v write %v", srv.ReadTimeout, srv.WriteTimeout)
	}
	if srv.Handler == nil || srv.ErrorLog == nil {
		t.Fatal("server needs a handler and an error logger")
	}
}

// schedulerHarness runs startBackupScheduler against a real database with a
// fixed clock and a backup function the test controls.
type schedulerHarness struct {
	repo     *repository.Repository
	clock    schedulerClock
	tickStop chan struct{}
}

func newSchedulerHarness(t *testing.T, stopTimeout time.Duration) *schedulerHarness {
	t.Helper()
	db, _ := openTestDatabase(t)
	if _, err := db.Exec(`INSERT INTO users (id, google_sub, email, name, picture_url) VALUES ('user-1', 'sub', 'user-1@example.com', 'User', '')`); err != nil {
		t.Fatal(err)
	}
	repo := repository.New(db)
	morning := time.Date(2026, 11, 13, 8, 0, 0, 0, time.UTC)
	schedules := service.NewBackupScheduleService(repo, func() time.Time { return morning })
	if _, err := schedules.Save("user-1", service.BackupScheduleInput{Frequency: "daily", Time: "09:00", TimeZone: "UTC"}); err != nil {
		t.Fatal(err)
	}
	harness := &schedulerHarness{repo: repo, tickStop: make(chan struct{})}
	harness.clock = schedulerClock{
		now:         func() time.Time { return morning.Add(time.Hour) },
		newTicker:   func() (<-chan time.Time, func()) { return nil, func() { close(harness.tickStop) } },
		stopTimeout: stopTimeout,
	}
	return harness
}

func TestStartBackupSchedulerDoesNothingWhenDisabled(t *testing.T) {
	logs := captureLogs(t)
	clock := schedulerClock{newTicker: func() (<-chan time.Time, func()) {
		t.Fatal("a disabled scheduler must not start a ticker")
		return nil, func() {}
	}}
	stop := startBackupScheduler(context.Background(), &config.Config{}, nil, nil, service.QuietHours{}, clock)
	stop()
	requireLogged(t, logs, "scheduled google drive backups are disabled")
}

func TestStartBackupSchedulerRunsDueBackupsAndStopsCleanly(t *testing.T) {
	logs := captureLogs(t)
	harness := newSchedulerHarness(t, 5*time.Second)
	backedUp := make(chan string, 1)
	backup := func(userID string) error {
		backedUp <- userID
		return nil
	}

	stop := startBackupScheduler(context.Background(), &config.Config{BackupSchedulerEnabled: true}, harness.repo, backup, service.QuietHours{}, harness.clock)
	if got := <-backedUp; got != "user-1" {
		t.Fatalf("backed up user %q, want user-1", got)
	}
	stop()

	<-harness.tickStop
	row, found, err := harness.repo.GetBackupSchedule("user-1")
	if err != nil || !found {
		t.Fatalf("schedule found=%t err=%v", found, err)
	}
	if row.LastRunResult != service.BackupResult(nil) {
		t.Fatalf("last run result = %q, want %q", row.LastRunResult, service.BackupResult(nil))
	}
	if strings.Contains(logs.String(), "still running at shutdown") {
		t.Fatalf("a finished backup must not be reported as running:\n%s", logs.String())
	}
}

func TestStartBackupSchedulerReportsBackupsStillRunningAtShutdown(t *testing.T) {
	logs := captureLogs(t)
	harness := newSchedulerHarness(t, time.Millisecond)
	started, release := make(chan struct{}), make(chan struct{})
	backup := func(string) error {
		close(started)
		<-release
		return nil
	}

	stop := startBackupScheduler(context.Background(), &config.Config{BackupSchedulerEnabled: true}, harness.repo, backup, service.QuietHours{}, harness.clock)
	<-started
	stop()
	close(release)

	requireLogged(t, logs, "scheduled google drive backups were still running at shutdown")
}

func TestInactiveSweepIntervalUsesHourlyWhenQuietHoursEnabled(t *testing.T) {
	if got := inactiveSweepInterval(service.QuietHours{}); got != 24*time.Hour {
		t.Fatalf("disabled interval = %v, want 24h", got)
	}
	qh, err := service.ParseQuietHours(true, "21:00", "09:00", "Europe/Madrid")
	if err != nil {
		t.Fatal(err)
	}
	if got := inactiveSweepInterval(qh); got != time.Hour {
		t.Fatalf("enabled interval = %v, want 1h", got)
	}
}

func TestStartBackupSchedulerSkipsDueBackupsDuringQuietHours(t *testing.T) {
	harness := newSchedulerHarness(t, 5*time.Second)
	ticks := make(chan time.Time)
	harness.clock.newTicker = func() (<-chan time.Time, func()) {
		return ticks, func() { close(harness.tickStop) }
	}
	qh, err := service.ParseQuietHours(true, "08:00", "12:00", "UTC")
	if err != nil {
		t.Fatal(err)
	}
	called := make(chan struct{}, 1)
	stop := startBackupScheduler(context.Background(), &config.Config{BackupSchedulerEnabled: true}, harness.repo, func(string) error {
		called <- struct{}{}
		return nil
	}, qh, harness.clock)
	ticks <- harness.clock.now()
	ticks <- harness.clock.now() // Wait for the startup quiet-hours check and first tick to finish.
	stop()
	<-harness.tickStop
	select {
	case <-called:
		t.Fatal("due backup must not run during quiet hours")
	default:
	}
	row, found, err := harness.repo.GetBackupSchedule("user-1")
	if err != nil || !found {
		t.Fatalf("schedule found=%t err=%v", found, err)
	}
	wantDue := time.Date(2026, 11, 13, 9, 0, 0, 0, time.UTC)
	if row.NextRunAt == nil || !row.NextRunAt.Equal(wantDue) {
		t.Fatalf("due schedule next_run_at = %v, want %v (must stay unclaimed)", row.NextRunAt, wantDue)
	}
}

// serverHarness is an environment whose listener, shutdown signal and clock
// are controlled by the test.
type serverHarness struct {
	env      environment
	dataDir  string
	logs     *syncBuffer
	listener net.Listener
	signals  chan chan<- os.Signal
}

func newServerHarness(t *testing.T) *serverHarness {
	t.Helper()
	dataDir := useDataDirectory(t)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	logs := &syncBuffer{}
	harness := &serverHarness{dataDir: dataDir, logs: logs, listener: listener, signals: make(chan chan<- os.Signal, 1)}
	harness.env = environment{
		stdout:          logs,
		stderr:          logs,
		listen:          func(string) (net.Listener, error) { return listener, nil },
		notify:          func(signals chan<- os.Signal) { harness.signals <- signals },
		shutdownTimeout: 5 * time.Second,
		clock: schedulerClock{
			now:         func() time.Time { return time.Date(2026, 11, 13, 8, 0, 0, 0, time.UTC) },
			newTicker:   func() (<-chan time.Time, func()) { return nil, func() {} },
			stopTimeout: 5 * time.Second,
		},
	}
	captureLogs(t)
	return harness
}

func TestRunServesRequestsUntilTheShutdownSignal(t *testing.T) {
	harness := newServerHarness(t)
	t.Setenv("LOG_LEVEL", "not-a-level")
	exitCode := make(chan int, 1)
	go func() { exitCode <- run(nil, harness.env) }()

	response, err := http.Get("http://" + harness.listener.Addr().String() + "/api/health")
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("health status = %d, want 200", response.StatusCode)
	}
	(<-harness.signals) <- syscall.SIGTERM

	if code := <-exitCode; code != 0 {
		t.Fatalf("exit code = %d, want 0", code)
	}
	if _, err := http.Get("http://" + harness.listener.Addr().String() + "/api/health"); err == nil {
		t.Fatal("the server still accepts connections after shutdown")
	}
	requireLogged(t, harness.logs, "invalid logging settings", "starting war room backend", "shutdown signal received", "war room backend stopped")
}

func TestRunFailsWhenStartupCannotComplete(t *testing.T) {
	tests := []struct {
		name    string
		prepare func(t *testing.T, harness *serverHarness)
		want    string
	}{
		{
			name: "invalid quiet hours configuration",
			prepare: func(t *testing.T, _ *serverHarness) {
				t.Setenv("QUIET_HOURS_ENABLED", "true")
				t.Setenv("QUIET_HOURS_START", "25:00")
				t.Setenv("QUIET_HOURS_END", "09:00")
			},
			want: "invalid quiet hours configuration",
		},
		{
			name: "database cannot be opened",
			prepare: func(t *testing.T, harness *serverHarness) {
				if err := os.Mkdir(filepath.Join(harness.dataDir, "jobs.db"), 0o700); err != nil {
					t.Fatal(err)
				}
			},
			want: "could not initialize database",
		},
		{
			name: "address cannot be bound",
			prepare: func(_ *testing.T, harness *serverHarness) {
				harness.env.listen = func(string) (net.Listener, error) { return nil, errors.New("address in use") }
			},
			want: "address in use",
		},
		{
			name: "listener fails while serving",
			prepare: func(_ *testing.T, harness *serverHarness) {
				_ = harness.listener.Close()
				harness.env.notify = func(chan<- os.Signal) {}
			},
			want: "server startup failed",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			harness := newServerHarness(t)
			test.prepare(t, harness)
			if code := run([]string{}, harness.env); code != 1 {
				t.Fatalf("exit code = %d, want 1", code)
			}
			requireLogged(t, harness.logs, test.want)
		})
	}
}

func TestRunDispatchesTheAPITokenCommand(t *testing.T) {
	harness := newServerHarness(t)
	if code := run([]string{"api-token"}, harness.env); code != 2 {
		t.Fatalf("exit code = %d, want 2", code)
	}
	requireLogged(t, harness.logs, "usage:", "server api-token create")
}

func TestMainExitsWithTheRunResult(t *testing.T) {
	originalArgs, originalExit := os.Args, exit
	t.Cleanup(func() { os.Args, exit = originalArgs, originalExit })
	os.Args = []string{"server", "api-token"}
	code := -1
	exit = func(status int) { code = status }

	main()

	if code != 2 {
		t.Fatalf("exit code = %d, want 2", code)
	}
}

func TestRunServerReportsAGracefulShutdownThatTimesOut(t *testing.T) {
	logs := captureLogs(t)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	handling, release := make(chan struct{}), make(chan struct{})
	srv := &http.Server{ReadHeaderTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		close(handling)
		<-release
		w.WriteHeader(http.StatusNoContent)
	})}
	signals := make(chan chan<- os.Signal, 1)
	env := environment{
		notify:          func(c chan<- os.Signal) { signals <- c },
		shutdownTimeout: time.Millisecond,
	}
	failure := make(chan *fatalError, 1)
	go func() { failure <- runServer(srv, listener, env) }()

	requestDone := make(chan struct{})
	go func() {
		defer close(requestDone)
		if response, err := http.Get("http://" + listener.Addr().String()); err == nil {
			_ = response.Body.Close()
		}
	}()
	<-handling
	(<-signals) <- syscall.SIGTERM

	if got := <-failure; got != nil {
		t.Fatalf("runServer failure = %v, want none", got)
	}
	requireLogged(t, logs, "graceful shutdown failed")
	close(release)
	<-requestDone
	_ = srv.Close()
}

func TestDefaultEnvironmentUsesTheRealProcessResources(t *testing.T) {
	env := defaultEnvironment()
	if env.stdout != os.Stdout || env.stderr != os.Stderr || env.shutdownTimeout != 10*time.Second || env.clock.stopTimeout != 10*time.Second {
		t.Fatalf("unexpected defaults: %+v", env)
	}
	ticks, stopTicks := env.clock.newTicker()
	if ticks == nil {
		t.Fatal("the scheduler ticker has no channel")
	}
	stopTicks()
	if env.clock.now().IsZero() {
		t.Fatal("the scheduler clock returned the zero time")
	}

	listener, err := env.listen("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	_ = listener.Close()

	signals := make(chan os.Signal, 1)
	env.notify(signals)
	signal.Stop(signals)
}
