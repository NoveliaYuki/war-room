package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func serveStatus(t *testing.T, status int) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func unreachableURL(t *testing.T) string {
	t.Helper()
	server := httptest.NewServer(http.NotFoundHandler())
	url := server.URL
	server.Close()
	return url
}

func TestRunReportsTheHealthEndpointStatus(t *testing.T) {
	tests := []struct {
		name string
		url  string
		want int
	}{
		{"healthy", serveStatus(t, http.StatusOK), 0},
		{"server error", serveStatus(t, http.StatusInternalServerError), 1},
		{"not found", serveStatus(t, http.StatusNotFound), 1},
		{"unreachable", unreachableURL(t), 1},
		{"malformed URL", "http://127.0.0.1:bad/api/health", 1},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := run(test.url); got != test.want {
				t.Fatalf("run(%q) = %d, want %d", test.url, got, test.want)
			}
		})
	}
}

func TestMainExitsWithTheProbeResult(t *testing.T) {
	originalURL, originalExit := healthURL, exit
	t.Cleanup(func() { healthURL, exit = originalURL, originalExit })
	var code = -1
	exit = func(status int) { code = status }

	healthURL = serveStatus(t, http.StatusOK)
	main()
	if code != 0 {
		t.Fatalf("exit code with a healthy server = %d, want 0", code)
	}
	healthURL = unreachableURL(t)
	main()
	if code != 1 {
		t.Fatalf("exit code with no server = %d, want 1", code)
	}
}

func TestDefaultHealthURLTargetsTheLocalAPI(t *testing.T) {
	if healthURL != "http://127.0.0.1:4040/api/health" {
		t.Fatalf("healthURL = %q", healthURL)
	}
}
