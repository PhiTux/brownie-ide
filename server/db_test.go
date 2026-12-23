package main

import (
	"database/sql"
	"path/filepath"
	"testing"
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
		INSERT INTO course_members VALUES ('c', 'mira');
		INSERT INTO projects (id, owner_id, kind, name, created, changed) VALUES ('t', 'lea', 'template', 'Konto', 1, 1), ('s', 'lea', 'solution', 'Konto', 1, 1),
			('own', 'lea', 'private', 'Zoo', 1, 1), ('copy', 'mira', 'copy', 'Konto', 1, 1), ('hers', 'mira', 'private', 'Spiel', 1, 1);
		INSERT INTO tasks (id, owner_id, title, text, template_id, solution_id, created) VALUES ('task', 'lea', 'Konto', 'Text', 't', 's', 1);
		INSERT INTO task_versions (id, task_id, created, state, solution, tests) VALUES (1, 'task', 1, '', '{}', '{}');
		INSERT INTO task_courses VALUES ('task', 'c', 1, 1), ('task', 'd', NULL, 1);
		INSERT INTO copies (project_id, task_id, user_id, version_id) VALUES ('copy', 'task', 'mira', 1);`) {
		if _, err := db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	if db, err = openDB(dir); err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for query, want := range map[string]string{
		`SELECT count(*) || '' FROM tasks`: "2",
		`SELECT solution_id || text || (SELECT kind FROM projects WHERE id = template_id) FROM tasks WHERE id = 'task'`: "sTextprivate",
		`SELECT template_id || coalesce(solution_id, '-') FROM tasks WHERE id != 'task'`:                                "own-",
		`SELECT group_concat(show_solution, '') FROM (SELECT * FROM task_courses ORDER BY course_id)`:                   "10",
		`SELECT project_id FROM copies JOIN copy_due USING (project_id)`:                                                "copy",
		`SELECT group_concat(published, '') FROM task_courses`:                                                          "11",
		`SELECT count(*) || '' FROM task_versions`:                                                                      "1",
		`SELECT count(*) || '' FROM pragma_foreign_key_check`:                                                           "0",
	} {
		var got string
		if err := db.QueryRow(query).Scan(&got); err != nil || got != want {
			t.Errorf("%s: %q %v", query, got, err)
		}
	}
}
