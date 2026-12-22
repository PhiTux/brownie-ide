package main

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"crypto/rand"

	_ "modernc.org/sqlite"
)

// Each entry brings the database one version further. Never change one that
// has been released, add another.
var migrations = []string{`
CREATE TABLE schools (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL
);
CREATE TABLE users (
	id TEXT PRIMARY KEY,
	school_id INTEGER NOT NULL DEFAULT 1 REFERENCES schools(id),
	login TEXT NOT NULL COLLATE NOCASE,
	name TEXT NOT NULL,
	role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'student')),
	-- A teacher may be an administrator as well.
	admin INTEGER NOT NULL DEFAULT 0,
	disabled INTEGER NOT NULL DEFAULT 0,
	created INTEGER NOT NULL,
	seen INTEGER NOT NULL DEFAULT 0,
	UNIQUE (school_id, login)
);
-- How somebody proves who they are is apart from the account, so that
-- another way, such as IServ, can be added.
CREATE TABLE passwords (
	user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	hash TEXT NOT NULL,
	-- Set by somebody else, so it has to be changed at the next login.
	temporary INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE sessions (
	token BLOB PRIMARY KEY, -- SHA-256 of what the browser has
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	seen INTEGER NOT NULL,
	stay INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE folders (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	parent_id TEXT REFERENCES folders(id),
	name TEXT NOT NULL
);
CREATE INDEX folders_user ON folders(user_id);
CREATE TABLE projects (
	id TEXT PRIMARY KEY,
	owner_id TEXT NOT NULL REFERENCES users(id),
	-- private: of its owner alone; template and solution: of a task;
	-- copy: what a student makes of a task.
	kind TEXT NOT NULL CHECK (kind IN ('private', 'template', 'solution', 'copy')),
	name TEXT NOT NULL,
	-- What the overview shows: number of classes, their places and arrows.
	summary TEXT NOT NULL DEFAULT '{}',
	created INTEGER NOT NULL,
	changed INTEGER NOT NULL,
	size INTEGER NOT NULL DEFAULT 0,
	-- Since when there are changes that are not in Git, or 0.
	dirty INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX projects_owner ON projects(owner_id);
CREATE INDEX projects_dirty ON projects(dirty) WHERE dirty > 0;
-- The Yjs document of each project, as a list of updates.
CREATE TABLE updates (
	id INTEGER PRIMARY KEY,
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	data BLOB NOT NULL
);
CREATE INDEX updates_project ON updates(project_id);
-- Who has changed a project since its last commit.
CREATE TABLE editors (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL,
	PRIMARY KEY (project_id, user_id)
);
-- Everybody sorts projects into folders of their own.
CREATE TABLE placements (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
	PRIMARY KEY (user_id, project_id)
);
`}

func openDB(dir string) (*sql.DB, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", "file:"+filepath.Join(dir, "brownie.db")+
		"?_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(1)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(8)
	var version int
	if err := db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
		return nil, fmt.Errorf("the data directory %s can't be used: %w", dir, err)
	}
	if version > len(migrations) {
		return nil, fmt.Errorf("the data in %s is from a newer version of Brownie", dir)
	}
	for ; version < len(migrations); version++ {
		tx, err := db.Begin()
		if err != nil {
			return nil, err
		}
		if _, err = tx.Exec(migrations[version]); err == nil {
			_, err = tx.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, version+1))
		}
		if err != nil {
			_ = tx.Rollback()
			return nil, fmt.Errorf("migration %d: %w", version+1, err)
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
	}
	return db, nil
}

func newID() string { return strings.ToLower(rand.Text()) }

func now() int64 { return time.Now().UnixMilli() }

// inTx runs fn in a transaction, which only one can have at a time.
func (s *Server) inTx(fn func(tx *sql.Tx) error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

type querier interface {
	Query(query string, args ...any) (*sql.Rows, error)
	QueryRow(query string, args ...any) *sql.Row
	Exec(query string, args ...any) (sql.Result, error)
}

// list reads all rows. The result is never nil, so that JSON has [].
func list[T any](q querier, scan func(row *sql.Rows, item *T) error, query string, args ...any) ([]T, error) {
	rows, err := q.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []T{}
	for rows.Next() {
		var item T
		if err := scan(rows, &item); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func strings1(q querier, query string, args ...any) ([]string, error) {
	return list(q, func(row *sql.Rows, item *string) error { return row.Scan(item) }, query, args...)
}
