package main

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func testSite(t *testing.T) site {
	t.Helper()
	s, err := newSite(fstest.MapFS{
		"index.html":            {Data: []byte("<!doctype html>" + strings.Repeat("<p>Brownie</p>", 100))},
		"_app/immutable/a.js":   {Data: []byte("1")},
		"runtime/jdk.bundle.gz": {Data: []byte("\x1f\x8bnot really")},
		"runtime/java.wasm":     {Data: []byte(strings.Repeat("\x00asm", 500))},
		".gitkeep":              {},
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func get(s site, method, url string, header ...string) *http.Response {
	r := httptest.NewRequest(method, url, nil)
	for i := 0; i < len(header); i += 2 {
		r.Header.Set(header[i], header[i+1])
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w.Result()
}

func TestHeaders(t *testing.T) {
	s := testSite(t)
	for _, test := range []struct{ url, contentType, encoding, cache string }{
		{"/", "text/html; charset=utf-8", "gzip", "no-cache"},
		{"/_app/immutable/a.js", "text/javascript; charset=utf-8", "", "public, max-age=31536000, immutable"},
		{"/runtime/java.wasm?v=1", "application/wasm", "gzip", "public, max-age=31536000, immutable"},
		{"/runtime/java.wasm", "application/wasm", "gzip", "no-cache"},
		{"/runtime/jdk.bundle.gz?v=1", "application/octet-stream", "", "public, max-age=31536000, immutable"},
	} {
		response := get(s, "GET", test.url, "Accept-Encoding", "gzip, br")
		h := response.Header
		if response.StatusCode != 200 || h.Get("Content-Type") != test.contentType || h.Get("Content-Encoding") != test.encoding || h.Get("Cache-Control") != test.cache {
			t.Errorf("%s: %d %v", test.url, response.StatusCode, h)
		}
		if h.Get("Cross-Origin-Opener-Policy") != "same-origin" || h.Get("Cross-Origin-Embedder-Policy") != "require-corp" {
			t.Errorf("%s: the page would not be isolated: %v", test.url, h)
		}
	}
}

func TestCompression(t *testing.T) {
	s := testSite(t)
	zipped := get(s, "GET", "/", "Accept-Encoding", "gzip")
	r, err := gzip.NewReader(zipped.Body)
	if err != nil {
		t.Fatal(err)
	}
	unpacked, _ := io.ReadAll(r)
	for _, accept := range []string{"", "br", "gzip;q=0"} {
		plain := get(s, "GET", "/", "Accept-Encoding", accept)
		body, _ := io.ReadAll(plain.Body)
		if plain.Header.Get("Content-Encoding") != "" || string(body) != string(unpacked) {
			t.Errorf("Accept-Encoding %q: %v", accept, plain.Header)
		}
	}
}

func TestStillCurrent(t *testing.T) {
	s := testSite(t)
	etag := get(s, "GET", "/").Header.Get("ETag")
	if status := get(s, "GET", "/", "If-None-Match", etag).StatusCode; status != http.StatusNotModified {
		t.Error(status)
	}
}

func TestRefused(t *testing.T) {
	s := testSite(t)
	for _, test := range []struct {
		method, url string
		status      int
	}{
		{"GET", "/missing", 404}, {"GET", "/.gitkeep", 404}, {"GET", "/runtime", 404}, {"GET", "/runtime/../index.html", 404}, {"POST", "/", 405}, {"HEAD", "/", 200},
	} {
		if status := get(s, test.method, test.url).StatusCode; status != test.status {
			t.Errorf("%s %s: %d", test.method, test.url, status)
		}
	}
	if _, err := newSite(fstest.MapFS{".gitkeep": {}}); err == nil {
		t.Error("a server without a web app started")
	}
}
