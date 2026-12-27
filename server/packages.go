package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// packages are those of Python that are too many to be part of the web app.
// The server gets each one when it is asked for it the first time, so that no
// browser has to ask somebody else. Pyodide's list says which ones there are,
// and what they have to be.
type packages struct {
	source string            // a directory or a URL
	sums   map[string]string // SHA-256 by name
	cache  string            // a directory
	client *http.Client

	mu      sync.Mutex
	loading map[string]*sync.Mutex
}

const packagesPath = "/api/python/"

func withPackages(next http.Handler, site fs.FS, source, data string) http.Handler {
	p := &packages{source: source, sums: map[string]string{}, loading: map[string]*sync.Mutex{}, client: &http.Client{Timeout: 5 * time.Minute}}
	if err := p.readList(site); err != nil {
		log.Printf("no packages for Python: %v", err)
	}
	if data != "" {
		p.cache = filepath.Join(data, "packages")
	} else {
		p.cache = filepath.Join(os.TempDir(), "brownie-packages")
	}
	mux := http.NewServeMux()
	mux.Handle("/", next)
	mux.Handle("GET "+packagesPath+"{name}", p)
	return mux
}

func (p *packages) readList(site fs.FS) error {
	var files struct{ Source string }
	var list struct {
		Packages map[string]struct {
			FileName string `json:"file_name"`
			SHA256   string `json:"sha256"`
		}
	}
	for name, into := range map[string]any{"python/files.json": &files, "python/pyodide-lock.json": &list} {
		data, err := fs.ReadFile(site, name)
		if err != nil {
			return err
		}
		if err := json.Unmarshal(data, into); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
	}
	if p.source == "" {
		p.source = files.Source
	}
	for _, entry := range list.Packages {
		if path.Base(entry.FileName) == entry.FileName {
			p.sums[entry.FileName] = entry.SHA256
		}
	}
	return nil
}

func (p *packages) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	sum, known := p.sums[name]
	if !known {
		http.NotFound(w, r)
		return
	}
	data, err := p.get(name, sum)
	if err != nil {
		log.Printf("package %s: %v", name, err)
		http.Error(w, "not available", http.StatusBadGateway)
		return
	}
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Type", "application/octet-stream")
	h.Set("Cache-Control", "public, max-age=31536000, immutable") // the version is in the name
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
}

func (p *packages) get(name, sum string) ([]byte, error) {
	// A whole class asks at the same time.
	p.mu.Lock()
	lock := p.loading[name]
	if lock == nil {
		lock = &sync.Mutex{}
		p.loading[name] = lock
	}
	p.mu.Unlock()
	lock.Lock()
	defer lock.Unlock()

	kept := filepath.Join(p.cache, name)
	if data, err := os.ReadFile(kept); err == nil && isSum(data, sum) {
		return data, nil
	}
	data, err := p.fetch(name)
	if err != nil {
		return nil, err
	}
	if !isSum(data, sum) {
		return nil, errors.New("not what Pyodide's list says")
	}
	// Without it, the next one has to wait as long.
	if err := os.MkdirAll(p.cache, 0o755); err != nil {
		log.Print(err)
	} else if err := os.WriteFile(kept+".part", data, 0o644); err != nil {
		log.Print(err)
	} else if err := os.Rename(kept+".part", kept); err != nil {
		log.Print(err)
	}
	return data, nil
}

func (p *packages) fetch(name string) ([]byte, error) {
	if !strings.Contains(p.source, "://") {
		return os.ReadFile(filepath.Join(p.source, name))
	}
	response, err := p.client.Get(strings.TrimSuffix(p.source, "/") + "/" + name)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, errors.New(response.Status)
	}
	return io.ReadAll(io.LimitReader(response.Body, 200<<20))
}

func isSum(data []byte, sum string) bool {
	actual := sha256.Sum256(data)
	return hex.EncodeToString(actual[:]) == sum
}
