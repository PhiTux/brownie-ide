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

// has tells whether the query finds anything.
func has(q querier, query string, args ...any) (bool, error) {
	var found bool
	err := q.QueryRow(`SELECT EXISTS (`+query+`)`, args...).Scan(&found)
	return found, err
}

func strings1(q querier, query string, args ...any) ([]string, error) {
	return list(q, func(row *sql.Rows, item *string) error { return row.Scan(item) }, query, args...)
}
