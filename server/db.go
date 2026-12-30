package main

import (
	"database/sql"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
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
`, `
CREATE TABLE courses (
	id TEXT PRIMARY KEY,
	school_id INTEGER NOT NULL DEFAULT 1 REFERENCES schools(id),
	name TEXT NOT NULL,
	year TEXT NOT NULL, -- "2026/27"
	code TEXT UNIQUE, -- to join, or NULL
	archived INTEGER NOT NULL DEFAULT 0,
	created INTEGER NOT NULL
);
CREATE TABLE course_teachers (
	course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	substitute INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (course_id, user_id)
);
CREATE TABLE course_members (
	course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	PRIMARY KEY (course_id, user_id)
);
CREATE INDEX course_members_user ON course_members(user_id);
CREATE TABLE tasks (
	id TEXT PRIMARY KEY,
	owner_id TEXT NOT NULL REFERENCES users(id),
	title TEXT NOT NULL,
	text TEXT NOT NULL,
	-- What the teachers work on. The solution also has the test classes.
	template_id TEXT NOT NULL REFERENCES projects(id),
	solution_id TEXT NOT NULL REFERENCES projects(id),
	created INTEGER NOT NULL
);
-- What students get: the state of a task when it was published.
CREATE TABLE task_versions (
	id INTEGER PRIMARY KEY,
	task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
	created INTEGER NOT NULL,
	state BLOB NOT NULL, -- Yjs, the template
	solution TEXT NOT NULL, -- texts by path, without test classes
	tests TEXT NOT NULL -- see testSet
);
CREATE INDEX task_versions_task ON task_versions(task_id);
CREATE TABLE task_courses (
	task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
	course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
	due INTEGER, -- NULL: no end
	show_solution INTEGER NOT NULL DEFAULT 0, -- after the due time
	PRIMARY KEY (task_id, course_id)
);
CREATE INDEX task_courses_course ON task_courses(course_id);
-- Which project a student has made of a task.
CREATE TABLE copies (
	project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
	task_id TEXT NOT NULL REFERENCES tasks(id),
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	version_id INTEGER NOT NULL REFERENCES task_versions(id),
	-- Files that both the student and the teacher have changed, as JSON.
	conflicts TEXT NOT NULL DEFAULT '[]',
	due_commit TEXT, -- the version at the due time, once that is over
	UNIQUE (task_id, user_id)
);
CREATE INDEX copies_user ON copies(user_id);
-- own: from the student's browser; late: the same after the due time;
-- check: from a teacher's browser.
CREATE TABLE results (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('own', 'late', 'check')),
	version_id INTEGER NOT NULL,
	hash TEXT NOT NULL, -- of the sources that were tested
	results TEXT NOT NULL,
	time INTEGER NOT NULL,
	PRIMARY KEY (project_id, kind)
);
-- Until when a student works on a copy without the teachers. Who has the
-- task in two courses has the longer time.
CREATE VIEW copy_due AS
	SELECT c.project_id, c.task_id, c.user_id, max(coalesce(tc.due, 9000000000000000)) AS due
	FROM copies c
	JOIN task_courses tc ON tc.task_id = c.task_id
	JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = c.user_id
	GROUP BY c.project_id;
-- The teachers of a copy.
CREATE VIEW copy_teachers AS
	SELECT DISTINCT c.project_id, ct.user_id
	FROM copies c
	JOIN task_courses tc ON tc.task_id = c.task_id
	JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = c.user_id
	JOIN course_teachers ct ON ct.course_id = tc.course_id;
-- Who may edit a task: its owner, and the teachers of its courses.
CREATE VIEW task_teachers AS
	SELECT id AS task_id, owner_id AS user_id FROM tasks
	UNION
	SELECT tc.task_id, ct.user_id FROM task_courses tc JOIN course_teachers ct ON ct.course_id = tc.course_id;
`, `
-- Teachers that the owner has let into a project, or who have asked.
CREATE TABLE shares (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	active INTEGER NOT NULL, -- 0: asked, without an answer
	minutes INTEGER, -- how long, NULL: until it is ended
	until INTEGER, -- NULL: until it is ended
	created INTEGER NOT NULL,
	PRIMARY KEY (project_id, user_id)
);
CREATE INDEX shares_user ON shares(user_id);
`, `
-- A software project: the students may invite each other to their copies.
ALTER TABLE tasks ADD COLUMN team INTEGER NOT NULL DEFAULT 0;
-- Whom the owner of a copy may invite: those who have the task in the same course.
CREATE VIEW copy_mates AS
	SELECT DISTINCT c.project_id, u.id AS user_id, u.name
	FROM copies c
	JOIN tasks t ON t.id = c.task_id AND t.team
	JOIN task_courses tc ON tc.task_id = t.id
	JOIN course_members own ON own.course_id = tc.course_id AND own.user_id = c.user_id
	JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id <> c.user_id
	JOIN users u ON u.id = cm.user_id AND u.role = 'student' AND NOT u.disabled;
`, `
-- Every project of a teacher can become a task, so each has a row in tasks.
-- template_id is that project, whose name is the title. The solution is a
-- project of its own, which is only listed with the one it belongs to.
ALTER TABLE tasks DROP COLUMN title;
ALTER TABLE tasks RENAME COLUMN solution_id TO old_solution;
ALTER TABLE tasks ADD COLUMN solution_id TEXT REFERENCES projects(id);
UPDATE tasks SET solution_id = old_solution;
ALTER TABLE tasks DROP COLUMN old_solution;
CREATE UNIQUE INDEX tasks_template ON tasks(template_id);
CREATE UNIQUE INDEX tasks_solution ON tasks(solution_id);
UPDATE projects SET kind = 'private' WHERE kind = 'template';
` + missingTasks + `;
-- Folders for the tasks of a course, the same for all who are in it.
CREATE TABLE course_folders (
	id TEXT PRIMARY KEY,
	course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
	parent_id TEXT REFERENCES course_folders(id),
	name TEXT NOT NULL
);
CREATE INDEX course_folders_course ON course_folders(course_id);
ALTER TABLE task_courses ADD COLUMN folder_id TEXT REFERENCES course_folders(id) ON DELETE SET NULL;
-- show_solution used to wait for the due time. Now it counts at once.
UPDATE task_courses SET show_solution = 0 WHERE due IS NULL OR due > unixepoch() * 1000;
-- Which course the user has looked at last.
ALTER TABLE users ADD COLUMN course_id TEXT REFERENCES courses(id) ON DELETE SET NULL;
`, `
-- Each course gets to see a task only when it is published there.
ALTER TABLE task_courses ADD COLUMN published INTEGER NOT NULL DEFAULT 0;
UPDATE task_courses SET published = 1 WHERE EXISTS (SELECT 1 FROM task_versions v WHERE v.task_id = task_courses.task_id);
-- Until then, it doesn't count for the copies that students have from another course.
DROP VIEW copy_due;
CREATE VIEW copy_due AS
	SELECT c.project_id, c.task_id, c.user_id, max(coalesce(tc.due, 9000000000000000)) AS due
	FROM copies c
	JOIN task_courses tc ON tc.task_id = c.task_id AND tc.published
	JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = c.user_id
	GROUP BY c.project_id;
DROP VIEW copy_teachers;
CREATE VIEW copy_teachers AS
	SELECT DISTINCT c.project_id, ct.user_id
	FROM copies c
	JOIN task_courses tc ON tc.task_id = c.task_id AND tc.published
	JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = c.user_id
	JOIN course_teachers ct ON ct.course_id = tc.course_id;
DROP VIEW copy_mates;
CREATE VIEW copy_mates AS
	SELECT DISTINCT c.project_id, u.id AS user_id, u.name
	FROM copies c
	JOIN tasks t ON t.id = c.task_id AND t.team
	JOIN task_courses tc ON tc.task_id = t.id AND tc.published
	JOIN course_members own ON own.course_id = tc.course_id AND own.user_id = c.user_id
	JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id <> c.user_id
	JOIN users u ON u.id = cm.user_id AND u.role = 'student' AND NOT u.disabled;
`, `
-- What the user has chosen, NULL: nothing yet.
ALTER TABLE users ADD COLUMN theme TEXT CHECK (theme IN ('light', 'dark', 'system'));
ALTER TABLE users ADD COLUMN language TEXT CHECK (language IN ('de', 'en'));
`, `
-- Whether the editor colours the code by its braces.
ALTER TABLE users ADD COLUMN scopes INTEGER CHECK (scopes IN (0, 1));
`, `
-- A hash of the test classes, to see whether they have changed. NULL: not known.
ALTER TABLE task_versions ADD COLUMN test_sources TEXT;
`, `
-- A task belongs to one course. Whoever shared one among several gets a copy of
-- its projects for each further course. The first course keeps the task.
CREATE TABLE split AS
	SELECT tc.task_id AS old, tc.course_id, lower(hex(randomblob(13))) AS new, t.template_id AS old_template, lower(hex(randomblob(13))) AS new_template,
		t.solution_id AS old_solution, CASE WHEN t.solution_id IS NOT NULL THEN lower(hex(randomblob(13))) END AS new_solution,
		-- Added to the numbers of the versions for those of the copies, in the same order.
		row_number() OVER (ORDER BY tc.rowid) * (SELECT coalesce(max(id), 0) FROM task_versions) AS step
	FROM task_courses tc JOIN tasks t ON t.id = tc.task_id
	WHERE EXISTS (SELECT 1 FROM task_courses first WHERE first.task_id = tc.task_id AND first.rowid < tc.rowid);
CREATE TABLE split_projects AS
	SELECT old_template AS old, new_template AS new FROM split UNION ALL SELECT old_solution, new_solution FROM split WHERE old_solution IS NOT NULL;
INSERT INTO projects (id, owner_id, kind, name, summary, created, changed, size, dirty)
	SELECT s.new, p.owner_id, p.kind, p.name, p.summary, p.created, p.changed, p.size, unixepoch() * 1000 FROM split_projects s JOIN projects p ON p.id = s.old;
INSERT INTO updates (project_id, data) SELECT s.new, u.data FROM split_projects s JOIN updates u ON u.project_id = s.old ORDER BY u.id;
INSERT INTO placements (user_id, project_id, folder_id) SELECT l.user_id, s.new, l.folder_id FROM split_projects s JOIN placements l ON l.project_id = s.old;
INSERT INTO tasks (id, owner_id, text, template_id, solution_id, created, team)
	SELECT s.new, t.owner_id, t.text, s.new_template, s.new_solution, t.created, t.team FROM split s JOIN tasks t ON t.id = s.old;
INSERT INTO task_versions (id, task_id, created, state, solution, tests, test_sources)
	SELECT v.id + s.step, s.new, v.created, v.state, v.solution, v.tests, v.test_sources FROM split s JOIN task_versions v ON v.task_id = s.old;
-- What students have made goes with their course, or if they are in several
-- of them, with the one that gives them the most time.
UPDATE copies SET task_id = s.new, version_id = copies.version_id + s.step FROM split s
	WHERE s.old = copies.task_id AND s.course_id = (
		SELECT tc.course_id FROM task_courses tc JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = copies.user_id
		WHERE tc.task_id = copies.task_id AND tc.published ORDER BY coalesce(tc.due, 9000000000000000) DESC, tc.rowid LIMIT 1);
UPDATE results SET version_id = results.version_id + s.step FROM copies c, split s WHERE c.project_id = results.project_id AND s.new = c.task_id;
UPDATE task_courses SET task_id = s.new FROM split s WHERE s.old = task_courses.task_id AND s.course_id = task_courses.course_id;
DROP TABLE split_projects;
DROP TABLE split;
CREATE UNIQUE INDEX task_courses_task ON task_courses(task_id);
`, `
-- Codes hold for a while only. Those from before, which had no end, are gone.
ALTER TABLE courses ADD COLUMN code_until INTEGER;
UPDATE courses SET code = NULL;
`, `
-- What somebody has written down about a user. Only the author sees it.
CREATE TABLE notes (
	author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	text TEXT NOT NULL,
	PRIMARY KEY (author_id, user_id)
);
CREATE INDEX notes_user ON notes(user_id);
`, `
-- When a user has last opened a task: its page or one of its projects.
CREATE TABLE opened (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
	time INTEGER NOT NULL,
	PRIMARY KEY (user_id, task_id)
);
CREATE INDEX opened_task ON opened(task_id);
INSERT INTO opened (user_id, task_id, time) SELECT c.user_id, c.task_id, p.changed FROM copies c JOIN projects p ON p.id = c.project_id;
`, `
-- Logging in with an account from elsewhere, see signin.go. kind: iserv.
CREATE TABLE sign_ins (
	kind TEXT PRIMARY KEY,
	active INTEGER NOT NULL,
	config TEXT NOT NULL -- JSON
);
-- Whose account somebody from there has. A user can be known by several subjects.
CREATE TABLE identities (
	kind TEXT NOT NULL,
	subject TEXT NOT NULL,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	PRIMARY KEY (kind, subject)
);
CREATE INDEX identities_user ON identities(user_id);
`, `
-- There is one note about a user now, which all teachers and administrators
-- share. What several have written comes below each other.
CREATE TABLE shared_notes (
	user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	text TEXT NOT NULL
);
INSERT INTO shared_notes (user_id, text)
	SELECT user_id, group_concat(text, char(10)) FROM (SELECT user_id, text FROM notes GROUP BY user_id, text ORDER BY user_id, min(rowid)) GROUP BY user_id;
DROP TABLE notes;
ALTER TABLE shared_notes RENAME TO notes;
`, `
-- How somebody wants to see projects and tasks. NULL: never chosen.
ALTER TABLE users ADD COLUMN list_view TEXT CHECK (list_view IN ('cards', 'rows'));
ALTER TABLE users ADD COLUMN list_sort TEXT CHECK (list_sort IN ('changed', 'created', 'name'));
`, `
-- Tasks have an order of their own, list_sort is only for projects.
ALTER TABLE users ADD COLUMN task_sort TEXT CHECK (task_sort IN ('changed', 'created', 'name'));
`, `
-- Without an end of the working time, teachers may open the copies at any
-- time. due is 0 then, as if it had been over from the beginning.
DROP VIEW copy_due;
CREATE VIEW copy_due AS
	SELECT c.project_id, c.task_id, c.user_id, max(coalesce(tc.due, 0)) AS due
	FROM copies c
	JOIN task_courses tc ON tc.task_id = c.task_id AND tc.published
	JOIN course_members cm ON cm.course_id = tc.course_id AND cm.user_id = c.user_id
	GROUP BY c.project_id;
`, `
-- What a course has is always a copy of a private project, of the kind
-- 'template'. origin_id is that private project, as long as there is one.
ALTER TABLE tasks ADD COLUMN origin_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
CREATE INDEX tasks_origin ON tasks(origin_id);
-- Until now it was the project itself. It stays with the course, with all that
-- belongs to it, and its owner gets a private one that is the same.
CREATE TABLE apart AS
	SELECT t.id AS old, lower(hex(randomblob(13))) AS new, t.template_id AS old_template, lower(hex(randomblob(13))) AS new_template,
		t.solution_id AS old_solution, CASE WHEN t.solution_id IS NOT NULL THEN lower(hex(randomblob(13))) END AS new_solution
	FROM tasks t JOIN projects p ON p.id = t.template_id AND p.kind = 'private' WHERE EXISTS (SELECT 1 FROM task_courses WHERE task_id = t.id);
CREATE TABLE apart_projects AS
	SELECT old_template AS old, new_template AS new FROM apart UNION ALL SELECT old_solution, new_solution FROM apart WHERE old_solution IS NOT NULL;
INSERT INTO projects (id, owner_id, kind, name, summary, created, changed, size, dirty)
	SELECT a.new, p.owner_id, p.kind, p.name, p.summary, p.created, p.changed, p.size, unixepoch() * 1000 FROM apart_projects a JOIN projects p ON p.id = a.old;
INSERT INTO updates (project_id, data) SELECT a.new, u.data FROM apart_projects a JOIN updates u ON u.project_id = a.old ORDER BY u.id;
UPDATE placements SET project_id = a.new FROM apart_projects a WHERE a.old = placements.project_id;
UPDATE shares SET project_id = a.new FROM apart_projects a WHERE a.old = shares.project_id;
INSERT INTO tasks (id, owner_id, text, template_id, solution_id, created, team)
	SELECT a.new, t.owner_id, t.text, a.new_template, a.new_solution, t.created, t.team FROM apart a JOIN tasks t ON t.id = a.old;
UPDATE tasks SET origin_id = a.new_template FROM apart a WHERE a.old = tasks.id;
UPDATE projects SET kind = 'template' WHERE id IN (SELECT old_template FROM apart);
DROP TABLE apart_projects;
DROP TABLE apart;
`, `
-- The folder somebody has looked at last among their projects, and that in the
-- course they have looked at last. Empty: what is in no folder, NULL: all. It
-- may be gone by now.
ALTER TABLE users ADD COLUMN folder TEXT;
ALTER TABLE users ADD COLUMN task_folder TEXT;
`, `
-- The PDFs that belong to the text of a task. They are in the directory
-- "files" under their hash, see files.go.
CREATE TABLE task_files (
	id TEXT PRIMARY KEY,
	task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	hash TEXT NOT NULL,
	size INTEGER NOT NULL,
	UNIQUE (task_id, name)
);
CREATE INDEX task_files_hash ON task_files(hash);
-- Private projects of students that they have begun among the tasks of a
-- course. It is only where they are listed: nobody else sees them there.
CREATE TABLE course_projects (
	project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
	course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
	folder_id TEXT REFERENCES course_folders(id) ON DELETE SET NULL,
	opened INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX course_projects_course ON course_projects(course_id);
`}

// missingTasks makes the rows in tasks for projects of teachers without one.
const missingTasks = `INSERT INTO tasks (id, owner_id, text, template_id, created)
	SELECT lower(hex(randomblob(13))), p.owner_id, '', p.id, p.created FROM projects p JOIN users u ON u.id = p.owner_id
	WHERE u.role = 'teacher' AND p.kind = 'private' AND NOT EXISTS (SELECT 1 FROM tasks WHERE template_id = p.id)`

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
	if version > 0 && version < len(migrations) {
		if err := backUp(db, dir, version); err != nil {
			return nil, fmt.Errorf("saving a copy of the database before it is changed: %w", err)
		}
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

const keptBackups = 5

// backUp copies the database before a newer Brownie changes it, so that one
// can go back to the older one. Of these copies, the last few are kept.
func backUp(db *sql.DB, dir string, version int) error {
	backups := filepath.Join(dir, "backups")
	if err := os.MkdirAll(backups, 0o700); err != nil {
		return err
	}
	// The time comes first, so that they are in order.
	target := filepath.Join(backups, fmt.Sprintf("%s-version%d.db", time.Now().UTC().Format("20060102-150405.000"), version))
	// Under its name only when it is complete.
	unfinished := filepath.Join(backups, "unfinished")
	if err := os.Remove(unfinished); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if _, err := db.Exec(`VACUUM INTO ?`, unfinished); err != nil {
		return err
	}
	if err := os.Rename(unfinished, target); err != nil {
		return err
	}
	log.Printf("saved the database as %s before changing it", target)
	old, err := filepath.Glob(filepath.Join(backups, "*-version*.db"))
	if err != nil {
		return err
	}
	slices.Sort(old)
	for _, path := range old[:max(0, len(old)-keptBackups)] {
		if err := os.Remove(path); err != nil {
			log.Printf("removing an old copy: %v", err)
		}
	}
	return nil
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

// has tells whether the query finds anything.
func has(q querier, query string, args ...any) (bool, error) {
	var found bool
	err := q.QueryRow(`SELECT EXISTS (`+query+`)`, args...).Scan(&found)
	return found, err
}

func strings1(q querier, query string, args ...any) ([]string, error) {
	return list(q, func(row *sql.Rows, item *string) error { return row.Scan(item) }, query, args...)
}
