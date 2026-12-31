package main

import (
	"testing"
	"time"
)

func (l *lesson) shares(b *browser, which string) []any {
	return obj(b.do("GET", "/api/shares", nil))[which].([]any)
}

func TestRequests(t *testing.T) {
	l := newLesson(t)
	l.teacher.do("POST", "/api/tasks/"+l.task+"/publish", l.tests())
	id := obj(l.mira.do("POST", "/api/tasks/"+l.task+"/open", nil))["project"].(string)
	project := "/api/projects/" + id
	lea := obj(obj(l.teacher.do("GET", "/api/me", nil))["user"])["id"].(string)
	tom := obj(obj(l.other.do("GET", "/api/me", nil))["user"])["id"].(string)
	row := func() map[string]any {
		for _, r := range l.teacher.do("GET", "/api/tasks/"+l.task+"/courses/"+l.course, nil).([]any) {
			if obj(r)["user"] == l.miraID {
				return obj(r)
			}
		}
		return nil
	}

	// Only teachers of the course may ask, and asking alone opens nothing.
	l.other.refused("not-found", "POST", project+"/request", nil)
	l.ben.refused("denied", "POST", project+"/request", nil)
	news, remove := l.s.live.add(l.miraID)
	defer remove()
	l.teacher.do("POST", project+"/request", nil)
	select {
	case <-news:
	default:
		t.Fatal("the student was not told")
	}
	l.teacher.refused("not-found", "GET", project, nil)
	if share := obj(row()["share"]); share["asked"] != true || row()["open"] != false {
		t.Fatal(row())
	}
	if asked := l.shares(l.mira, "owned"); len(asked) != 1 || obj(asked[0])["state"] != "asked" || obj(asked[0])["person"] != "Lea Lehrkraft" {
		t.Fatal(asked)
	}

	// Nobody but the owner answers.
	l.teacher.refused("not-found", "PUT", project+"/shares/"+lea, fields{"allow": true})
	l.ben.refused("not-found", "PUT", project+"/shares/"+lea, fields{"allow": true})
	l.ben.refused("not-found", "DELETE", project+"/shares/"+lea, nil)
	l.mira.do("DELETE", project+"/shares/"+lea, nil)
	l.mira.refused("request-over", "PUT", project+"/shares/"+lea, fields{"allow": true})
	l.mira.refused("request-over", "PUT", project+"/shares/"+tom, fields{"allow": true})

	l.teacher.do("POST", project+"/request", nil)
	l.mira.do("PUT", project+"/shares/"+lea, fields{"allow": true})
	doc, c := l.teacher.open(id)
	if !synced(c) {
		t.Fatal("allowed, but not let in")
	}
	if row()["open"] != true || obj(row()["share"])["asked"] != false {
		t.Fatal(row())
	}
	write(doc, "Konto.java", "class Konto { /* Tipp */ }")
	until(t, "the teacher's change", func() bool {
		now, _ := l.s.rooms.content(id)
		return now.texts["Konto.java"] == "class Konto { /* Tipp */ }"
	})
	if owned := l.shares(l.mira, "owned"); obj(owned[0])["present"] != true || obj(owned[0])["until"] == nil {
		t.Fatal(owned)
	}
	if given := l.shares(l.teacher, "given"); len(given) != 1 || obj(given[0])["person"] != "Mira" {
		t.Fatal(given)
	}
	// Being let in is not being the owner.
	l.teacher.refused("not-found", "DELETE", project, nil)

	gone := func() bool { return len(l.s.rooms.present()) == 0 }
	l.mira.do("DELETE", project+"/shares/"+lea, nil)
	until(t, "the teacher to be out", gone)
	l.teacher.refused("not-found", "GET", project, nil)

	// It ends by itself, and a request does not wait for ever.
	l.teacher.do("POST", project+"/request", nil)
	l.mira.do("PUT", project+"/shares/"+lea, fields{"allow": true})
	if _, c := l.teacher.open(id); !synced(c) {
		t.Fatal("not let in")
	}
	if _, err := l.s.db.Exec(`UPDATE shares SET until = ?`, now()-1); err != nil {
		t.Fatal(err)
	}
	l.s.endWorkingTimes()
	until(t, "the teacher to be out", gone)
	l.teacher.do("POST", project+"/request", nil)
	if _, err := l.s.db.Exec(`UPDATE shares SET created = ?`, now()-requestTime.Milliseconds()); err != nil {
		t.Fatal(err)
	}
	l.s.endWorkingTimes()
	if owned := l.shares(l.mira, "owned"); len(owned) != 0 {
		t.Fatal(owned)
	}

	// Afterwards no request is needed, but the student still sees who is there.
	l.due(time.Now().Add(-time.Minute))
	if _, c := l.teacher.open(id); !synced(c) {
		t.Fatal("not let in")
	}
	if owned := l.shares(l.mira, "owned"); len(owned) != 1 || obj(owned[0])["state"] != "open" {
		t.Fatal(owned)
	}
	// So there is nobody to invite, until there is time again.
	if people := l.mira.do("GET", project+"/people", nil).([]any); len(people) != 0 {
		t.Fatal(people)
	}
	l.mira.refused("not-found", "PUT", project+"/shares/"+lea, fields{"minutes": 45})
	l.due(time.Now().Add(time.Hour))
	l.mira.do("PUT", project+"/shares/"+lea, fields{"minutes": 45})
}

func TestInvitations(t *testing.T) {
	l := newLesson(t)
	id := l.mira.project("Privat", map[string]string{"A.java": "class A {}"})
	project := "/api/projects/" + id
	lea := obj(obj(l.teacher.do("GET", "/api/me", nil))["user"])["id"].(string)
	tom := obj(obj(l.other.do("GET", "/api/me", nil))["user"])["id"].(string)
	l.teacher.refused("not-found", "POST", project+"/request", nil)
	l.teacher.refused("not-found", "GET", project+"/people", nil)
	if people := l.mira.do("GET", project+"/people", nil).([]any); len(people) != 1 || obj(people[0])["id"] != lea {
		t.Fatal(people)
	}
	l.mira.refused("not-found", "PUT", project+"/shares/"+tom, fields{"minutes": 45})
	l.mira.refused("not-found", "PUT", project+"/shares/"+l.miraID, fields{"minutes": 45})
	l.mira.refused("invalid", "PUT", project+"/shares/"+lea, fields{"minutes": 0})
	l.mira.do("PUT", project+"/shares/"+lea, fields{"minutes": nil})
	if info := obj(l.teacher.do("GET", project, nil)); info["mine"] != false || info["mayWrite"] != true || info["owner"] != "Mira" {
		t.Fatal(info)
	}
	// The teacher can't pass it on, but leave.
	l.teacher.refused("not-found", "PUT", project+"/shares/"+tom, fields{"minutes": 45})
	l.teacher.do("DELETE", project+"/shares/"+lea, nil)
	l.teacher.refused("not-found", "GET", project, nil)
}

func TestSoftwareProject(t *testing.T) {
	l := newLesson(t)
	l.teacher.do("POST", "/api/tasks/"+l.task+"/publish", l.tests())
	id := obj(l.mira.do("POST", "/api/tasks/"+l.task+"/open", nil))["project"].(string)
	project := "/api/projects/" + id
	ben := obj(obj(l.ben.do("GET", "/api/me", nil))["user"])["id"].(string)
	cem, cemID := l.person(l.teacher, "Cem", "student") // not in the course
	team := func(on bool) { l.teacher.do("PATCH", "/api/tasks/"+l.task, fields{"team": on}) }

	// Not in an ordinary task, and never in a private project.
	l.mira.refused("not-found", "PUT", project+"/shares/"+ben, fields{"minutes": nil})
	team(true)
	private := "/api/projects/" + l.mira.project("Privat", nil)
	l.mira.refused("not-found", "PUT", private+"/shares/"+ben, fields{"minutes": nil})
	l.mira.refused("not-found", "PUT", project+"/shares/"+cemID, fields{"minutes": nil})
	if people := l.mira.do("GET", project+"/people", nil).([]any); len(people) != 2 || obj(people[1])["id"] != ben || obj(people[1])["teacher"] != false {
		t.Fatal(people)
	}
	l.ben.refused("not-found", "GET", project, nil)
	l.mira.do("PUT", project+"/shares/"+ben, fields{"minutes": nil})
	doc, c := l.ben.open(id)
	if !synced(c) {
		t.Fatal("invited, but not let in")
	}
	write(doc, "Konto.java", "class Konto { /* Ben */ }")
	until(t, "Ben's change", func() bool {
		now, _ := l.s.rooms.content(id)
		return now.texts["Konto.java"] == "class Konto { /* Ben */ }"
	})
	// Ben sees the task there, may run its tests, but not pass the project on.
	if info := obj(l.ben.do("GET", project+"/task", nil)); info["team"] != true {
		t.Fatal(info)
	}
	content, _ := l.s.rooms.content(id)
	l.ben.do("POST", project+"/tests", fields{"hash": hashSources(content.texts)})
	l.ben.do("POST", "/api/tasks/"+l.task+"/open?project="+id, nil)
	cem.refused("not-found", "POST", "/api/tasks/"+l.task+"/open?project="+id, nil)
	l.ben.refused("not-found", "PUT", project+"/shares/"+cemID, fields{"minutes": nil})
	if a := obj(l.tasks(l.ben)[0]); a["project"] != nil || obj(a["shared"].([]any)[0])["owner"] != "Mira" {
		t.Fatal(a)
	}
	for _, r := range l.teacher.do("GET", "/api/tasks/"+l.task+"/courses/"+l.course, nil).([]any) {
		if row := obj(r); row["user"] == ben && (len(row["with"].([]any)) != 1 || row["project"] != nil) {
			t.Fatal(row)
		}
	}

	// After the working time only the teachers need no invitation.
	l.due(time.Now().Add(-time.Minute))
	if people := l.mira.do("GET", project+"/people", nil).([]any); len(people) != 1 || obj(people[0])["id"] != ben {
		t.Fatal(people)
	}

	// No software project any more: Ben is out.
	team(false)
	until(t, "Ben to be out", func() bool { return len(l.s.rooms.present()) == 0 })
	l.ben.refused("not-found", "GET", project, nil)
	if given := l.shares(l.ben, "given"); len(given) != 0 {
		t.Fatal(given)
	}
	// And whoever leaves the course is, too.
	team(true)
	l.ben.do("GET", project, nil)
	l.teacher.do("DELETE", "/api/courses/"+l.course+"/members/"+ben, nil)
	l.ben.refused("not-found", "GET", project, nil)
}
