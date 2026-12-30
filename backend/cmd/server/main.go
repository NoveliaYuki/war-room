// Command server runs the War Room HTTP API and, when a static directory is configured, the frontend. With the
// api-token argument it manages personal API tokens instead.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"war-room/backend/pkg/config"
	"war-room/backend/pkg/database"
	"war-room/backend/pkg/handlers"
	"war-room/backend/pkg/logging"
	"war-room/backend/pkg/middleware"
	"war-room/backend/pkg/repository"
	"war-room/backend/pkg/service"
)

// environment holds the process-level inputs of the server so that tests can
// replace the listener, the shutdown signals and the clock.
type environment struct {
	stdout, stderr  io.Writer
	listen          func(address string) (net.Listener, error)
	notify          func(signals chan<- os.Signal)
	shutdownTimeout time.Duration
	clock           schedulerClock
}

// schedulerClock supplies the time sources of the backup scheduler.
type schedulerClock struct {
	now         func() time.Time
	newTicker   func() (ticks <-chan time.Time, stop func())
	stopTimeout time.Duration
}

// fatalError is a failure that stops the server from running.
type fatalError struct {
	message string
	err     error
}

// exit ends the process; tests replace it.
var exit = os.Exit

func main() {
	exit(run(os.Args[1:], defaultEnvironment()))
}

func defaultEnvironment() environment {
	return environment{
		stdout:          os.Stdout,
		stderr:          os.Stderr,
		listen:          listenTCP,
		notify:          notifyShutdown,
		shutdownTimeout: 10 * time.Second,
		clock: schedulerClock{
			now: time.Now,
			newTicker: func() (<-chan time.Time, func()) {
				ticker := time.NewTicker(time.Minute)
				return ticker.C, ticker.Stop
			},
			stopTimeout: 10 * time.Second,
		},
	}
}

func listenTCP(address string) (net.Listener, error) {
	return net.Listen("tcp", address)
}

func notifyShutdown(signals chan<- os.Signal) {
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM, syscall.SIGINT)
}

// run executes the api-token command or the server, as selected by args, and
// returns the process exit code.
func run(args []string, env environment) int {
	if len(args) > 0 && args[0] == "api-token" {
		return runAPITokenCLI(args[1:], env.stdout, env.stderr)
	}
	if failure := serve(env); failure != nil {
		slog.Error(failure.message, "error", failure.err.Error())
		return 1
	}
	return 0
}

// serve starts every service and the HTTP server, then blocks until a
// shutdown signal arrives or the server fails.
func serve(env environment) *fatalError {
	cfg := config.Load()
	if err := logging.Setup(env.stdout, cfg.LogLevel, cfg.LogFormat); err != nil {
		slog.Warn("invalid logging settings; using defaults where needed", "error", err.Error())
	}
	quietHours, err := service.ParseQuietHours(cfg.QuietHoursEnabled, cfg.QuietHoursStart, cfg.QuietHoursEnd, cfg.QuietHoursTimeZone)
	if err != nil {
		return &fatalError{"invalid quiet hours configuration", err}
	}
	logStartup(cfg, quietHours)

	service.RemoveStaleBackupTempFiles(cfg.DataDir)

	db, err := database.InitDB(cfg)
	if err != nil {
		return &fatalError{"could not initialize database", err}
	}
	defer func() { _ = db.Close() }()
	removeStaleGoogleDriveFile(cfg)

	repo := repository.New(db)
	schedulerContext, stopScheduler := context.WithCancel(context.Background())
	defer stopScheduler()
	jobSvc := service.NewJobService(repo, cfg)
	if err := jobSvc.MigrateLegacyCVAttachments(); err != nil {
		return &fatalError{"could not migrate legacy CV attachments", err}
	}
	authSvc := service.NewAuthService(db, cfg)
	driveSvc := service.NewDriveBackupService(db, cfg, func(userID string, w io.Writer) error { return jobSvc.ExportArchive(userID, w) })
	logGoogleConfigurationIssues(driveSvc)
	jobSvc.SetDriveTrigger(driveSvc.Trigger)
	service.StartInactiveWaitingSchedulerWithQuietHours(schedulerContext, repo, inactiveSweepInterval(quietHours), quietHours, driveSvc.Trigger)
	defer startBackupScheduler(schedulerContext, cfg, repo, driveSvc.BackupNow, quietHours, env.clock)()

	h := handlers.NewHandler(jobSvc, service.NewLogoService(cfg), cfg)
	h.SetDriveService(driveSvc)
	h.SetBackupScheduleService(service.NewBackupScheduleService(repo, env.clock.now))
	h.SetAuthService(authSvc)

	srv := newHTTPServer(cfg, buildHandler(h, cfg, authSvc))
	listener, err := env.listen(srv.Addr)
	if err != nil {
		return &fatalError{"server startup failed", err}
	}
	return runServer(srv, listener, env)
}

func logStartup(cfg *config.Config, quietHours service.QuietHours) {
	slog.Info("starting war room backend", "host", cfg.Host, "port", cfg.Port,
		"data_dir", cfg.DataDir, "static_dir", cfg.StaticDir, "log_level", cfg.LogLevel, "log_format", cfg.LogFormat,
		"test_mode", cfg.TestMode, "https_only_sessions", cfg.SessionCookieSecure,
		"job_import_enabled", cfg.JobImportEnabled, "logo_lookup_enabled", cfg.LogoLookupEnabled,
		"backup_scheduler_enabled", cfg.BackupSchedulerEnabled, "quiet_hours", quietHours.String(),
		"allowed_email_count", len(cfg.AuthAllowedEmails))
}

func inactiveSweepInterval(quietHours service.QuietHours) time.Duration {
	if quietHours.Enabled() {
		return time.Hour
	}
	return 24 * time.Hour
}

// buildHandler registers the routes and wraps them in the production
// middleware chain.
func buildHandler(h *handlers.Handler, cfg *config.Config, authSvc *service.AuthService) http.Handler {
	mux := http.NewServeMux()
	h.RegisterRoutes(mux)
	return middleware.Chain(
		mux,
		middleware.Logger,
		middleware.Recoverer,
		middleware.SecurityHeaders,
		middleware.CORS(cfg.CORSAllowed),
		middleware.RequireSession(authSvc, "/api/test/session"),
	)
}

// startBackupScheduler starts the automatic Drive backup scheduler, checking
// for due backups on every tick outside quietHours, and returns a function
// that stops it. Stop runs before the database closes and waits briefly for
// running uploads.
func startBackupScheduler(ctx context.Context, cfg *config.Config, repo *repository.Repository, backup func(userID string) error, quietHours service.QuietHours, clock schedulerClock) func() {
	if !cfg.BackupSchedulerEnabled {
		slog.Info("scheduled google drive backups are disabled")
		return func() {}
	}
	ticks, stopTicks := clock.newTicker()
	scheduler := service.NewBackupScheduler(repo, backup, clock.now)
	scheduler.SetQuietHours(quietHours)
	scheduler.Start(ctx, ticks)
	return func() {
		stopTicks()
		if !scheduler.Stop(clock.stopTimeout) {
			slog.Warn("scheduled google drive backups were still running at shutdown")
		}
	}
}

// logGoogleConfigurationIssues prints exactly which Google-related
// environment variables are missing or invalid to the server's own log.
// This detail must never reach an HTTP client (handleGoogleConnect requires
// no session, so any unauthenticated caller could read it); the generic
// service.ErrGoogleNotConfigured message is what HTTP responses carry.
func logGoogleConfigurationIssues(drive *service.DriveBackupService) {
	if issues := drive.ConfigurationIssues(); len(issues) > 0 {
		slog.Warn("google sign-in is not configured", "issues", strings.Join(issues, "; "))
	}
}

// removeStaleGoogleDriveFile deletes the pre-multi-user Drive credential
// file. Credentials now live per-user in the google_drive_accounts table;
// this file is dead weight that would otherwise sit on disk holding a live
// refresh token nothing reads anymore.
func removeStaleGoogleDriveFile(cfg *config.Config) {
	path := filepath.Join(cfg.DataDir, "google-drive.json")
	if err := os.Remove(path); err == nil {
		slog.Info("removed pre-multi-user google drive credential file; reconnect Drive after signing in", "path", path)
	} else if !os.IsNotExist(err) {
		slog.Warn("could not remove stale google drive credential file", "path", path, "error", err.Error())
	}
}

// maxHeaderBytes bounds the request line and headers at 64 KiB. Session cookies and API tokens are far
// smaller, and nginx already refuses larger headers in front of the app.
const maxHeaderBytes = 64 << 10

func newHTTPServer(cfg *config.Config, handler http.Handler) *http.Server {
	serverAddr := fmt.Sprintf("%s:%d", cfg.Host, cfg.Port)
	// No whole-request Read/Write timeouts: they would cut off large backup
	// transfers and uploads on slow links. Body sizes are bounded per handler.
	return &http.Server{
		Addr:              serverAddr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		MaxHeaderBytes:    maxHeaderBytes,
		ErrorLog:          slog.NewLogLogger(slog.Default().Handler(), slog.LevelWarn),
		IdleTimeout:       120 * time.Second,
	}
}

// runServer serves on listener until a shutdown signal arrives, then drains
// requests for up to the shutdown timeout. A server that fails before a
// signal arrives is reported as a startup failure.
func runServer(srv *http.Server, listener net.Listener, env environment) *fatalError {
	serverErrChan := make(chan error, 1)
	go func() {
		slog.Info("war room backend listening", "addr", srv.Addr)
		if err := srv.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErrChan <- err
		}
	}()

	shutdownChan := make(chan os.Signal, 1)
	env.notify(shutdownChan)

	select {
	case err := <-serverErrChan:
		return &fatalError{"server startup failed", err}
	case sig := <-shutdownChan:
		slog.Info("shutdown signal received; draining requests", "signal", sig.String())
	}

	ctx, cancel := context.WithTimeout(context.Background(), env.shutdownTimeout)
	defer cancel()

	if err := srv.Shutdown(ctx); err != nil {
		slog.Error("graceful shutdown failed", "error", err.Error())
	} else {
		slog.Info("war room backend stopped")
	}
	return nil
}
