package main

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func TestPackages(t *testing.T) {
	asked := map[string]int{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked[r.URL.Path]++
		_, _ = w.Write([]byte("wheel"))
	}))
	defer upstream.Close()
	sum := sha256.Sum256([]byte("wheel"))
	site := fstest.MapFS{
		"python/files.json":        {Data: []byte(`{"source": "` + upstream.URL + `/full/", "files": {}}`)},
		"python/pyodide-lock.json": {Data: []byte(`{"packages": {"a": {"file_name": "a-1.whl", "sha256": "` + hex.EncodeToString(sum[:]) + `"}, "b": {"file_name": "b-1.whl", "sha256": "00"}}}`)},
	}
	data := t.TempDir()
	handler := withPackages(http.NotFoundHandler(), site, "", data)
	get := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w
	}
	for range 2 {
		if w := get("/api/python/a-1.whl"); w.Code != 200 || w.Body.String() != "wheel" {
			t.Fatal(w.Code, w.Body)
		}
	}
	if asked["/full/a-1.whl"] != 1 {
		t.Error("not kept", asked)
	}
	if w := get("/api/python/b-1.whl"); w.Code != http.StatusBadGateway {
		t.Error("delivered something else", w.Code)
	}
	for _, path := range []string{"/api/python/c.whl", "/api/python/..%2Fa-1.whl", "/api/python/"} {
		if w := get(path); w.Code != http.StatusNotFound {
			t.Error(path, w.Code)
		}
	}
	// A school without the internet has them in a directory.
	directory := t.TempDir()
	if err := os.WriteFile(filepath.Join(directory, "a-1.whl"), []byte("wheel"), 0o600); err != nil {
		t.Fatal(err)
	}
	handler = withPackages(http.NotFoundHandler(), site, directory, t.TempDir())
	if w := get("/api/python/a-1.whl"); w.Code != 200 {
		t.Error(w.Code)
	}
}
