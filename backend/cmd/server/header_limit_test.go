package main

import (
	"net"
	"net/http"
	"strings"
	"testing"

	"war-room/backend/pkg/config"
)

// TestRegressionHTTPServerBoundsRequestHeaders fails when the server accepts
// request headers beyond the explicit 64 KiB limit.
func TestRegressionHTTPServerBoundsRequestHeaders(t *testing.T) {
	srv := newHTTPServer(&config.Config{Host: "127.0.0.1", Port: 0}, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	if srv.MaxHeaderBytes != maxHeaderBytes || maxHeaderBytes != 64<<10 {
		t.Fatalf("MaxHeaderBytes = %d, want %d", srv.MaxHeaderBytes, 64<<10)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = srv.Serve(listener) }()
	t.Cleanup(func() { _ = srv.Close() })
	for _, test := range []struct {
		name string
		size int
		want int
	}{{"small header", 1 << 10, http.StatusNoContent}, {"header over the limit", maxHeaderBytes + 8192, http.StatusRequestHeaderFieldsTooLarge}} {
		request, err := http.NewRequest(http.MethodGet, "http://"+listener.Addr().String()+"/", nil)
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("X-Padding", strings.Repeat("a", test.size))
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatalf("%s: %v", test.name, err)
		}
		_ = response.Body.Close()
		if response.StatusCode != test.want {
			t.Fatalf("%s: status %d, want %d", test.name, response.StatusCode, test.want)
		}
	}
}
