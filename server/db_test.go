package main

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A database from before every project of a teacher could become a task.
func TestMigrationOfTasks(t *testing.T) {
	dir := t.TempDir()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(dir, "brownie.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	for _, query := range append(migrations[:4:4], `PRAGMA user_version = 4`, `
		INSERT INTO schools (id, name) VALUES (1, 'S');
		INSERT INTO users (id, login, name, role, created) VALUES ('lea', 'lea', 'Lea', 'teacher', 1), ('mira', 'mira', 'Mira', 'student', 1);
		INSERT INTO courses (id, name, year, created) VALUES ('c', '10b', '', 1), ('d', '10c', '', 1);
		INSERT INTO users (id, login, name, role, created) VALUES ('ben', 'ben', 'Ben', 'student', 1), ('both', 'both', 'Ada', 'student', 1);
		INSERT INTO course_members VALUES ('c', 'mira'), ('d', 'ben'), ('c', 'both'), ('d', 'both');
		INSERT INTO projects (id, owner_id, kind, name, created, changed) VALUES ('t', 'lea', 'template', 'Konto', 1, 1), ('s', 'lea', 'solution', 'Konto', 1, 1),
			('own', 'lea', 'private', 'Zoo', 1, 1), ('copy', 'mira', 'copy', 'Konto', 1, 1), ('hers', 'mira', 'private', 'Spiel', 1, 1),
			('bens', 'ben', 'copy', 'Konto', 1, 1), ('adas', 'both', 'copy', 'Konto', 1, 1);
		INSERT INTO updates (project_id, data) VALUES ('t', 'eins'), ('s', 'gut'), ('t', 'zwei');
		INSERT INTO folders (id, user_id, name) VALUES ('f', 'lea', 'F');
		INSERT INTO placements VALUES ('lea', 't', 'f');
		INSERT INTO tasks (id, owner_id, title, text, template_id, solution_id, created) VALUES ('task', 'lea', 'Konto', 'Text', 't', 's', 1);
		INSERT INTO task_versions (id, task_id, created, state, solution, tests) VALUES (1, 'task', 1, 'alt', '{}', '{}'), (2, 'task', 2, 'neu', '{}', '{}');
		INSERT INTO task_courses VALUES ('task', 'c', 1, 1), ('task', 'd', NULL, 1);
		INSERT INTO copies (project_id, task_id, user_id, version_id) VALUES ('copy', 'task', 'mira', 1), ('bens', 'task', 'ben', 2), ('adas', 'task', 'both', 1);
		INSERT INTO results VALUES ('bens', 'own', 1, 'h', '[]', 1);`) {
		if _, err := db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	if db, err = openDB(dir); err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// What was there before is kept.
	copies, _ := filepath.Glob(filepath.Join(dir, "backups", "*-version4.db"))
	if len(copies) != 1 {
		t.Fatal(copies)
	}
	before, err := sql.Open("sqlite", "file:"+copies[0])
	if err != nil {
		t.Fatal(err)
	}
	defer before.Close()
	var version, users int
	if err := before.QueryRow(`SELECT (SELECT user_version FROM pragma_user_version), (SELECT count(*) FROM users)`).Scan(&version, &users); err != nil || version != 4 || users != 4 {
		t.Fatal(version, users, err)
	}
	for range keptBackups + 2 {
		if err := backUp(db, dir, 5); err != nil {
			t.Fatal(err)
		}
		time.Sleep(2 * time.Millisecond)
	}
	if kept, _ := os.ReadDir(filepath.Join(dir, "backups")); len(kept) != keptBackups {
		t.Fatal(kept)
	}
	for query, want := range map[string]string{
		`SELECT count(*) || '' FROM tasks`: "5",
		`SELECT solution_id || text || (SELECT kind FROM projects WHERE id = template_id) FROM tasks WHERE id = 'task'`: "sTexttemplate",
		// The owner keeps a private project like each of the two.
		`SELECT group_concat(kind || name, ' ') FROM projects WHERE owner_id = 'lea' AND kind <> 'solution' AND id NOT IN ('own', 't') ORDER BY kind`:                                                                                                                         "templateKonto privateKonto privateKonto",
		`SELECT p.kind || o.text || (SELECT kind FROM projects WHERE id = o.solution_id) || (SELECT group_concat(data, '') FROM updates WHERE project_id = p.id) FROM tasks t JOIN projects p ON p.id = t.origin_id JOIN tasks o ON o.template_id = p.id WHERE t.id = 'task'`: "privateTextsolutioneinszwei",
		`SELECT count(*) || '' FROM placements l JOIN projects p ON p.id = l.project_id WHERE p.kind = 'private'`:                                                                                                                                                             "2",
		`SELECT template_id || coalesce(solution_id, '-') FROM tasks WHERE text = ''`:                                                                                                                                                                                         "own-",
		`SELECT group_concat(show_solution, '') FROM (SELECT * FROM task_courses ORDER BY course_id)`:                                                                                                                                                                         "10",
		`SELECT group_concat(project_id, ' ') FROM (SELECT project_id FROM copies JOIN copy_due USING (project_id) ORDER BY project_id)`:                                                                                                                                      "adas bens copy",
		`SELECT group_concat(published, '') FROM task_courses`:                                                                                                                                                                                                                "11",
		`SELECT count(*) || '' FROM task_versions`: "4",
		// Each course has a task of its own now, with its projects and what its students have made.
		`SELECT course_id FROM task_courses WHERE task_id = 'task'`:                                                                                                                                                             "c",
		`SELECT group_concat(project_id, ' ') FROM (SELECT project_id FROM copies WHERE task_id = 'task')`:                                                                                                                      "copy",
		`SELECT group_concat(state, ' ') FROM (SELECT v.state FROM copies c JOIN task_versions v ON v.id = c.version_id AND v.task_id = c.task_id ORDER BY project_id)`:                                                         "alt neu alt",
		`SELECT v.state FROM results r JOIN copies c USING (project_id) JOIN task_versions v ON v.id = r.version_id AND v.task_id = c.task_id`:                                                                                  "alt",
		`SELECT group_concat(data, ' ') FROM (SELECT data FROM updates WHERE project_id = (SELECT t.template_id FROM tasks t JOIN task_courses tc ON tc.task_id = t.id AND tc.course_id = 'd') ORDER BY id)`:                    "eins zwei",
		`SELECT CAST(data AS TEXT) || p.kind || p.name FROM updates u JOIN projects p ON p.id = u.project_id WHERE p.id = (SELECT t.solution_id FROM tasks t JOIN task_courses tc ON tc.task_id = t.id AND tc.course_id = 'd')`: "gutsolutionKonto",
		`SELECT count(*) || '' FROM placements WHERE folder_id = 'f'`:                                                                                                                                                           "2",
		`SELECT count(*) || '' FROM pragma_foreign_key_check`:                                                                                                                                                                   "0",
	} {
		var got string
		if err := db.QueryRow(query).Scan(&got); err != nil || got != want {
			t.Errorf("%s: %q %v", query, got, err)
		}
	}
}

// Until then everybody had notes of their own.
func TestMigrationOfNotes(t *testing.T) {
	const version = 14
	dir := t.TempDir()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(dir, "brownie.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	for _, query := range append(migrations[:version:version], fmt.Sprintf(`PRAGMA user_version = %d`, version), `
		INSERT INTO schools (id, name) VALUES (1, 'S');
		INSERT INTO users (id, login, name, role, created) VALUES ('lea', 'lea', 'Lea', 'teacher', 1), ('tom', 'tom', 'Tom', 'teacher', 1), ('ada', 'ada', 'Ada', 'teacher', 1),
			('mira', 'mira', 'Mira', 'student', 1), ('ben', 'ben', 'Ben', 'student', 1);
		INSERT INTO notes (author_id, user_id, text) VALUES ('tom', 'mira', 'Abi 2028'), ('lea', 'mira', 'Klasse 10b'), ('ada', 'mira', 'Abi 2028'), ('lea', 'ben', 'x');`) {
		if _, err := db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	if db, err = openDB(dir); err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for user, want := range map[string]string{"mira": "Abi 2028\nKlasse 10b", "ben": "x"} {
		var got string
		if err := db.QueryRow(`SELECT text FROM notes WHERE user_id = ?`, user).Scan(&got); err != nil || got != want {
			t.Errorf("%s: %q %v", user, got, err)
		}
	}
}
