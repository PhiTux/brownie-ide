package main

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// The PDFs that belong to the text of a task. As that, they count at once,
// without being published anew. Each is stored once under its hash, however
// many tasks have it: every course gets a copy of a task.

const (
	maxTaskFile  = 20 << 20
	maxTaskFiles = 20
)

type taskFile struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Size int64  `json:"size"`
}

// taskFiles guards the directory, so that nothing is removed as unused before
// the database knows who uses it.
type taskFiles struct{ mu sync.Mutex }

func (s *Server) filesOf(task string) ([]taskFile, error) {
	return list(s.db, func(row *sql.Rows, f *taskFile) error { return row.Scan(&f.ID, &f.Name, &f.Size) },
		`SELECT id, name, size FROM task_files WHERE task_id = ? ORDER BY name COLLATE NOCASE`, task)
}

// cleanFileName keeps the name without a path. It always ends with .pdf.
func cleanFileName(name string) (string, error) {
	name = strings.TrimSpace(norm.NFC.String(name[strings.LastIndexAny(name, `/\`)+1:]))
	if !utf8.ValidString(name) || utf8.RuneCountInString(name) > 150 || strings.ContainsFunc(name, func(r rune) bool { return r < ' ' || r == 0x7f }) {
		return "", refuse(http.StatusBadRequest, "name-invalid")
	}
	if !strings.HasSuffix(strings.ToLower(name), ".pdf") {
		return "", refuse(http.StatusBadRequest, "not-pdf")
	}
	return name, nil
}

// storeFile writes the data where its hash says, unless it is there.
func (s *Server) storeFile(data []byte) (string, error) {
	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	if err := os.MkdirAll(s.path("files"), 0o700); err != nil {
		return "", err
	}
	if _, err := os.Stat(s.path("files", hash)); err == nil {
		return hash, nil
	}
	// Under its name only when it is complete.
	if err := os.WriteFile(s.path("files", "unfinished"), data, 0o600); err != nil {
		return "", err
	}
	return hash, os.Rename(s.path("files", "unfinished"), s.path("files", hash))
}

// removeUnusedFiles deletes what belongs to no task any more.
func (s *Server) removeUnusedFiles() {
	s.files.mu.Lock()
	defer s.files.mu.Unlock()
	entries, err := os.ReadDir(s.path("files"))
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	for _, entry := range entries {
		var used bool
		if used, err = has(s.db, `SELECT 1 FROM task_files WHERE hash = ?`, entry.Name()); err == nil && !used {
			err = os.Remove(s.path("files", entry.Name()))
		}
		if err != nil {
			break
		}
	}
	if err != nil {
		log.Printf("removing unused files: %v", err)
	}
}

// maySeeFiles is for those who see the text of the task: its teachers, the
// course once it is published, and whoever may open a copy of it.
func (s *Server) maySeeFiles(task string, user *User) (bool, error) {
	may, err := has(s.db, takesPart, task, user.ID)
	if may || err != nil {
		return may, err
	}
	if user.Role == "teacher" {
		if may, err = has(s.db, `SELECT 1 FROM task_teachers WHERE task_id = ? AND user_id = ?`, task, user.ID); may || err != nil {
			return may, err
		}
	}
	copies, err := strings1(s.db, `SELECT project_id FROM copies WHERE task_id = ?1 AND (user_id = ?2 OR project_id IN (SELECT project_id FROM shares WHERE user_id = ?2))`, task, user.ID)
	for _, project := range copies {
		if level, err := s.accessTo(project, user); err != nil || level >= mayRead {
			return err == nil, err
		}
	}
	return false, err
}

// filesChanged tells the course of the task, if there is one.
func (s *Server) filesChanged(task string) error {
	course, err := s.courseOf(task)
	if err != nil || course == nil || !course.Published {
		return err
	}
	return s.courseChanged(course.ID)
}

func (s *Server) taskFileRoutes() {
	// The body is the PDF. One of the same name is replaced.
	s.handle("POST /api/tasks/{id}/files", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		name, err := cleanFileName(c.URL.Query().Get("name"))
		if err != nil {
			return nil, err
		}
		data, err := c.readBytes(maxTaskFile)
		var known *apiError
		if errors.As(err, &known) {
			return nil, refuse(http.StatusRequestEntityTooLarge, "pdf-large")
		} else if err != nil {
			return nil, err
		}
		// Some have a few bytes before that.
		if !bytes.Contains(data[:min(len(data), 1024)], []byte("%PDF-")) {
			return nil, refuse(http.StatusBadRequest, "not-pdf")
		}
		s.files.mu.Lock()
		defer s.files.mu.Unlock()
		hash, err := s.storeFile(data)
		if err != nil {
			return nil, err
		}
		err = s.inTx(func(tx *sql.Tx) error {
			if _, err := tx.Exec(`DELETE FROM task_files WHERE task_id = ? AND name = ?`, id, name); err != nil {
				return err
			}
			if _, err := tx.Exec(`INSERT INTO task_files (id, task_id, name, hash, size) VALUES (?, ?, ?, ?, ?)`, newID(), id, name, hash, len(data)); err != nil {
				return err
			}
			var count int
			if err := tx.QueryRow(`SELECT count(*) FROM task_files WHERE task_id = ?`, id).Scan(&count); err != nil {
				return err
			}
			if count > maxTaskFiles {
				return refuse(http.StatusConflict, "too-many-files")
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
		if err := s.filesChanged(id); err != nil {
			return nil, err
		}
		return s.filesOf(id)
	})

	s.handle("DELETE /api/tasks/{id}/files/{file}", teachers, func(c *call) (any, error) {
		id, err := s.ownTask(c)
		if err != nil {
			return nil, err
		}
		if _, err := s.db.Exec(`DELETE FROM task_files WHERE id = ? AND task_id = ?`, c.PathValue("file"), id); err != nil {
			return nil, err
		}
		if err := s.filesChanged(id); err != nil {
			return nil, err
		}
		return s.filesOf(id)
	})

	// The name is for the browser, which shows it above the PDF.
	s.handle("GET /api/tasks/{id}/files/{file}/{name}", loggedIn, func(c *call) (any, error) {
		id := c.PathValue("id")
		if may, err := s.maySeeFiles(id, c.user); err != nil || !may {
			return nil, firstOf(err, errNotFound)
		}
		var name, hash string
		if err := s.db.QueryRow(`SELECT name, hash FROM task_files WHERE id = ? AND task_id = ?`, c.PathValue("file"), id).Scan(&name, &hash); err != nil {
			return nil, err
		}
		file, err := os.Open(s.path("files", hash))
		if err != nil {
			return nil, err
		}
		defer file.Close()
		h := c.w.Header()
		h.Set("Content-Type", "application/pdf")
		h.Set("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": name}))
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Cache-Control", "private, no-cache")
		h.Set("ETag", `"`+hash+`"`)
		http.ServeContent(c.w, c.Request, "", time.Time{}, file)
		return nil, nil
	})
}
