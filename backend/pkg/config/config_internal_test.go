package config

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAbsoluteDataDirectoryFallsBackWhenAbsolutePathLookupFails(t *testing.T) {
	original := absolutePath
	t.Cleanup(func() { absolutePath = original })
	absolutePath = func(string) (string, error) {
		return "", errors.New("working directory unavailable")
	}
	relative := filepath.Join("relative", "data")
	if got := absoluteDataDirectory(relative); got != relative {
		t.Fatalf("fallback path=%q, want %q", got, relative)
	}
}

func TestAbsoluteDataDirectoryReturnsAbsolutePath(t *testing.T) {
	got := absoluteDataDirectory(filepath.Join("relative", "data"))
	if !filepath.IsAbs(got) {
		t.Fatalf("path=%q is not absolute", got)
	}
	if !strings.HasSuffix(got, filepath.Join("relative", "data")) {
		t.Fatalf("path=%q lost the relative suffix", got)
	}
}

func TestCreateDataDirectoriesReturnsFilesystemErrors(t *testing.T) {
	root := t.TempDir()
	blockingFile := filepath.Join(root, "not-a-directory")
	if err := os.WriteFile(blockingFile, []byte("file"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := createDataDirectories(&Config{
		DataDir: blockingFile, AttachmentsDir: filepath.Join(root, "attachments"), LogosDir: filepath.Join(root, "logos"),
	}); err == nil {
		t.Fatal("directory creation under a file should fail")
	}
}

func TestLoadUsesEnvironmentOverridesAndCreatesDirectories(t *testing.T) {
	directory := t.TempDir()
	static := filepath.Join(directory, "static")
	t.Setenv("WARROOM_DATA_DIR", directory)
	t.Setenv("PORT", "5050")
	t.Setenv("HOST", "0.0.0.0")
	t.Setenv("STATIC_DIR", static)
	t.Setenv("CORS_ALLOWED_ORIGINS", "https://app.example")
	t.Setenv("LOGO_LOOKUP_ENABLED", "true")
	t.Setenv("WARROOM_INITIAL_BACKUP", filepath.Join(directory, "seed.json"))
	cfg := Load()
	if cfg.Port != 5050 || cfg.Host != "0.0.0.0" || cfg.StaticDir != static || cfg.CORSAllowed != "https://app.example" || !cfg.LogoLookupEnabled {
		t.Fatalf("environment overrides not applied: %+v", cfg)
	}
	for _, path := range []string{cfg.DataDir, cfg.AttachmentsDir, cfg.CVDir, cfg.LogosDir} {
		if info, err := os.Stat(path); err != nil || !info.IsDir() {
			t.Errorf("directory %q not created: %v", path, err)
		}
	}
}

func TestConfigurationHelpersFallBackForInvalidValues(t *testing.T) {
	t.Setenv("PORT", "invalid")
	if got := configuredPort(); got != 4040 {
		t.Fatalf("invalid port=%d", got)
	}
	t.Setenv("PORT", "0")
	if got := configuredPort(); got != 4040 {
		t.Fatalf("zero port=%d", got)
	}
	t.Setenv("LOGO_LOOKUP_ENABLED", "invalid")
	if boolOrDefault("LOGO_LOOKUP_ENABLED", true) != true {
		t.Fatal("invalid bool did not preserve fallback")
	}
	t.Setenv("LOGO_LOOKUP_ENABLED", "false")
	if boolOrDefault("LOGO_LOOKUP_ENABLED", true) {
		t.Fatal("false bool override was ignored")
	}
	t.Setenv("WARROOM_DATA_DIR", "custom-data")
	if got := configuredDataDirectory(); got != "custom-data" {
		t.Fatalf("configured data directory=%q", got)
	}
	t.Setenv("WARROOM_DATA_DIR", "")
	if got := configuredDataDirectory(); got != "data" {
		t.Fatalf("default data directory=%q", got)
	}
	t.Setenv("STATIC_DIR", "")
	if got := configuredStaticDirectory(); got != "frontend/public" {
		t.Fatalf("default static directory=%q", got)
	}
}

func TestAllowedEmailsParsesTrimsLowercasesAndSkipsEmptyEntries(t *testing.T) {
	t.Setenv("AUTH_ALLOWED_EMAILS", "")
	if got := allowedEmails(); got != nil {
		t.Fatalf("empty allowlist = %+v, want nil", got)
	}
	t.Setenv("AUTH_ALLOWED_EMAILS", " Allowed@Example.com , ,second@example.com,")
	got := allowedEmails()
	want := []string{"allowed@example.com", "second@example.com"}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("allowedEmails() = %+v, want %+v", got, want)
	}
}

func TestLoadParsesAuthAllowedEmails(t *testing.T) {
	t.Setenv("WARROOM_DATA_DIR", t.TempDir())
	t.Setenv("AUTH_ALLOWED_EMAILS", "One@Example.com, two@example.com")
	cfg := Load()
	if len(cfg.AuthAllowedEmails) != 2 || cfg.AuthAllowedEmails[0] != "one@example.com" || cfg.AuthAllowedEmails[1] != "two@example.com" {
		t.Fatalf("cfg.AuthAllowedEmails = %+v", cfg.AuthAllowedEmails)
	}
}

func TestLoadPanicsWhenTestModeCombinesWithSecureSessionCookie(t *testing.T) {
	t.Setenv("WARROOM_DATA_DIR", t.TempDir())
	t.Setenv("WARROOM_TEST_MODE", "true")
	t.Setenv("SESSION_COOKIE_SECURE", "true")
	defer func() {
		if recover() == nil {
			t.Fatal("Load did not panic with WARROOM_TEST_MODE and SESSION_COOKIE_SECURE both true")
		}
	}()
	Load()
}

func TestLoadAllowsTestModeWithNonSecureSessionCookie(t *testing.T) {
	t.Setenv("WARROOM_DATA_DIR", t.TempDir())
	t.Setenv("WARROOM_TEST_MODE", "true")
	t.Setenv("SESSION_COOKIE_SECURE", "false")
	cfg := Load()
	if !cfg.TestMode || cfg.SessionCookieSecure {
		t.Fatalf("cfg = %+v", cfg)
	}
}

func TestLoadQuietHoursDefaultsAndOverrides(t *testing.T) {
	t.Setenv("WARROOM_DATA_DIR", t.TempDir())
	cfg := Load()
	if cfg.QuietHoursEnabled || cfg.QuietHoursStart != "" || cfg.QuietHoursEnd != "" || cfg.QuietHoursTimeZone != "UTC" {
		t.Fatalf("unexpected quiet hours defaults: enabled=%t start=%q end=%q tz=%q",
			cfg.QuietHoursEnabled, cfg.QuietHoursStart, cfg.QuietHoursEnd, cfg.QuietHoursTimeZone)
	}

	t.Setenv("QUIET_HOURS_ENABLED", "true")
	t.Setenv("QUIET_HOURS_START", " 21:00 ")
	t.Setenv("QUIET_HOURS_END", " 09:00 ")
	t.Setenv("QUIET_HOURS_TIME_ZONE", " Europe/Madrid ")
	cfg = Load()
	if !cfg.QuietHoursEnabled || cfg.QuietHoursStart != "21:00" || cfg.QuietHoursEnd != "09:00" || cfg.QuietHoursTimeZone != "Europe/Madrid" {
		t.Fatalf("unexpected quiet hours overrides: enabled=%t start=%q end=%q tz=%q",
			cfg.QuietHoursEnabled, cfg.QuietHoursStart, cfg.QuietHoursEnd, cfg.QuietHoursTimeZone)
	}

	t.Setenv("QUIET_HOURS_TIME_ZONE", "   ")
	if got := Load().QuietHoursTimeZone; got != "UTC" {
		t.Fatalf("blank quiet hours time zone = %q, want UTC", got)
	}
}
