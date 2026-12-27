package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"
)

type file struct {
	data        []byte
	gzipped     []byte // nil if not worth it
	contentType string
	etag        string
}

// site holds the web app in memory, with its texts compressed once.
type site map[string]*file

// The system's list of types is missing in an image without a system.
var contentTypes = map[string]string{
	".css":   "text/css; charset=utf-8",
	".html":  "text/html; charset=utf-8",
	".js":    "text/javascript; charset=utf-8",
	".mjs":   "text/javascript; charset=utf-8",
	".json":  "application/json",
	".svg":   "image/svg+xml",
	".wasm":  "application/wasm",
	".webp":  "image/webp",
	".woff2": "font/woff2",
}

func newSite(files fs.FS) (site, error) {
	s := site{}
	err := fs.WalkDir(files, ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || name == ".gitkeep" {
			return err
		}
		data, err := fs.ReadFile(files, name)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(data)
		f := &file{data: data, contentType: contentTypes[path.Ext(name)], etag: hex.EncodeToString(sum[:12])}
		if f.contentType == "" {
			// Also the JDK, jdk.bundle.gz: the page unpacks it itself, so
			// it must not be declared as compressed.
			f.contentType = "application/octet-stream"
		}
		switch path.Ext(name) {
		case ".css", ".html", ".js", ".mjs", ".json", ".svg", ".wasm":
			var buffer bytes.Buffer
			w, _ := gzip.NewWriterLevel(&buffer, gzip.BestCompression)
			_, _ = w.Write(data) // writing to memory does not fail
			_ = w.Close()
			if buffer.Len() < len(data)*9/10 {
				f.gzipped = buffer.Bytes()
			}
		}
		s["/"+name] = f
		return nil
	})
	if err != nil {
		return nil, err
	}
	if s["/index.html"] == nil {
		return nil, errors.New("the web app is missing: build it and copy web/build to server/www, or use -www")
	}
	return s, nil
}

func (s site) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "same-origin")
	// Without these two the page gets no shared memory, and Java no threads.
	h.Set("Cross-Origin-Opener-Policy", "same-origin")
	h.Set("Cross-Origin-Embedder-Policy", "require-corp")

	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		h.Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	name := r.URL.Path
	if name == "/" {
		name = "/index.html"
	}
	f := s[name]
	if f == nil {
		http.NotFound(w, r)
		return
	}

	// The names of the first two and the queries of the others change with the content.
	if strings.HasPrefix(name, "/_app/immutable/") || strings.HasSuffix(name, ".whl") || ((strings.HasPrefix(name, "/runtime/") || strings.HasPrefix(name, "/junit/") || strings.HasPrefix(name, "/python/")) && r.URL.Query().Has("v")) {
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		h.Set("Cache-Control", "no-cache") // that is: ask whether it is still current
	}
	h.Set("Content-Type", f.contentType)
	data, etag := f.data, f.etag
	if f.gzipped != nil {
		h.Set("Vary", "Accept-Encoding")
		if acceptsGzip(r.Header.Get("Accept-Encoding")) {
			h.Set("Content-Encoding", "gzip")
			data, etag = f.gzipped, etag+"-gz"
		}
	}
	h.Set("ETag", `"`+etag+`"`)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
}

func acceptsGzip(header string) bool {
	for part := range strings.SplitSeq(header, ",") {
		coding, quality, _ := strings.Cut(part, ";")
		if strings.TrimSpace(coding) == "gzip" {
			q := strings.ReplaceAll(quality, " ", "")
			return q != "q=0" && !strings.HasPrefix(q, "q=0.0")
		}
	}
	return false
}
