package main

import (
	"crypto/tls"
	"net"
	"net/http/httptest"
	"strings"
	"testing"

	ber "github.com/go-asn1-ber/asn1-ber"
	"github.com/go-ldap/ldap/v3"
)

type fakePerson struct {
	dn, password string
	attributes   map[string]string
	groups       []string
}

// fakeLDAP answers what Brownie asks, and nothing else.
type fakeLDAP struct {
	address string
	people  []*fakePerson
}

func newFakeLDAP(t *testing.T, secure *tls.Config) *fakeLDAP {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeLDAP{address: listener.Addr().String()}
	if secure != nil {
		listener = tls.NewListener(listener, secure)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go f.serve(conn)
		}
	}()
	return f
}

func (f *fakeLDAP) serve(conn net.Conn) {
	defer conn.Close()
	for {
		request, err := ber.ReadPacket(conn)
		if err != nil || len(request.Children) < 2 {
			return
		}
		op := request.Children[1]
		send := func(tag ber.Tag, children ...*ber.Packet) {
			answer := ber.NewSequence("")
			answer.AppendChild(ber.NewInteger(ber.ClassUniversal, ber.TypePrimitive, ber.TagInteger, request.Children[0].Value, ""))
			content := ber.Encode(ber.ClassApplication, ber.TypeConstructed, tag, nil, "")
			for _, child := range children {
				content.AppendChild(child)
			}
			answer.AppendChild(content)
			_, _ = conn.Write(answer.Bytes())
		}
		text := func(s string) *ber.Packet {
			return ber.NewString(ber.ClassUniversal, ber.TypePrimitive, ber.TagOctetString, s, "")
		}
		done := func(tag ber.Tag, code int) {
			send(tag, ber.NewInteger(ber.ClassUniversal, ber.TypePrimitive, ber.TagEnumerated, code, ""), text(""), text(""))
		}
		entry := func(dn string, attributes map[string]string) {
			list := ber.NewSequence("")
			for name, value := range attributes {
				values := ber.Encode(ber.ClassUniversal, ber.TypeConstructed, ber.TagSet, nil, "")
				values.AppendChild(text(value))
				one := ber.NewSequence("")
				one.AppendChild(text(name))
				one.AppendChild(values)
				list.AppendChild(one)
			}
			send(ldap.ApplicationSearchResultEntry, text(dn), list)
		}
		switch op.Tag {
		case ldap.ApplicationBindRequest:
			dn, password := op.Children[1].Value.(string), op.Children[2].Data.String()
			code := ldap.LDAPResultInvalidCredentials
			if dn == "cn=leser" && password == "geheim" || password == "" { // as some servers do
				code = ldap.LDAPResultSuccess
			}
			for _, p := range f.people {
				if p.dn == dn && p.password == password {
					code = ldap.LDAPResultSuccess
				}
			}
			done(ldap.ApplicationBindResponse, code)
		case ldap.ApplicationSearchRequest:
			filter, _ := ldap.DecompileFilter(op.Children[6])
			if op.Children[0].Value.(string) == "" {
				entry("", map[string]string{"namingContexts": "dc=schule"})
			}
			for _, p := range f.people {
				if filter == "(uid=*)" || strings.EqualFold(filter, "(uid="+ldap.EscapeFilter(p.attributes["uid"])+")") {
					entry(p.dn, p.attributes)
				}
				if strings.Contains(filter, "(member="+p.dn+")") {
					for _, group := range p.groups {
						entry("cn="+group+",ou=gruppen,dc=schule", map[string]string{"cn": group})
					}
				}
			}
			done(ldap.ApplicationSearchResultDone, ldap.LDAPResultSuccess)
		default:
			return
		}
	}
}

func TestLDAP(t *testing.T) {
	s := newSchool(t)
	admin := s.admin()
	const settings = "/api/settings/ldap"
	expect := func(got, want any) {
		t.Helper()
		if got != want {
			t.Fatalf("%q instead of %q", got, want)
		}
	}
	web := httptest.NewUnstartedServer(nil)
	web.StartTLS() // for its certificate
	defer web.Close()
	f := newFakeLDAP(t, &tls.Config{Certificates: web.TLS.Certificates})
	mira := &fakePerson{"uid=mira,ou=Klasse 9,ou=Schüler,dc=schule", "mira-passwort", map[string]string{"uid": "mira.muster", "cn": "Mira Muster", "entryUUID": "1"}, nil}
	lena := &fakePerson{"uid=lena,ou=leute,dc=schule", "lena-passwort", map[string]string{"uid": "lena.lehr", "givenName": "Lena", "sn": "Lehr", "entryUUID": "2"}, []string{"Kollegium"}}
	eva := &fakePerson{"uid=eva,ou=leute,dc=schule", "eva-passwort", map[string]string{"uid": "eva", "cn": "Eva Eltern", "entryUUID": "3"}, nil}
	tom := &fakePerson{"uid=tom,ou=leute,dc=schule", "tom-passwort", map[string]string{"uid": "tom.test", "cn": "Tom Test", "entryUUID": "4"}, []string{"kollegium"}}

	// Only administrators set it up, and the secret does not come back.
	teacher, _ := s.person(admin, "Tom Test", "teacher")
	teacher.refused("denied", "GET", settings, nil)
	config := fields{"active": true, "address": "ldaps://" + f.address, "security": "tls", "user": "cn=leser", "secret": "falsch", "teachers": []string{"KOLLEGIUM"}, "students": []string{"OU=Schüler, dc=schule"}}
	for _, path := range []string{"", "/person", "/certificate"} {
		method := "POST"
		if path == "" {
			method = "PUT"
		}
		teacher.refused("denied", method, settings+path, config)
	}
	admin.refused("ldap-certificate", "PUT", settings, config)
	seen := admin.do("POST", settings+"/certificate", config).(map[string]any)
	config["certificate"] = "unsinn"
	admin.refused("ldap-certificate", "PUT", settings, config)
	config["certificate"] = seen["certificate"]
	admin.refused("ldap-user", "PUT", settings, config)
	config["secret"] = "geheim"
	admin.refused("ldap-empty", "PUT", settings, config)
	f.people = []*fakePerson{mira, lena, eva, tom}
	admin.do("PUT", settings, config)
	got := admin.do("GET", settings, nil).(map[string]any)
	if got["secret"] != nil || got["hasSecret"] != true || got["address"] != f.address || got["problem"] != "" {
		t.Fatal(got)
	}
	config["secret"] = ""
	admin.do("PUT", settings, config) // keeps it
	for name, value := range map[string]any{"address": "anderswo", "user": "cn=x", "security": "starttls", "certificate": ""} {
		other := fields{}
		for key, value := range config {
			other[key] = value
		}
		other[name] = value
		if name == "security" {
			other["address"] = f.address
		}
		admin.refused("ldap-secret", "PUT", settings, other) // else it could be sent elsewhere
	}
	config["address"] = "a b"
	admin.refused("ldap-address", "PUT", settings, config)
	config["address"] = f.address

	// To try it before anybody logs in.
	config["login"] = "Lena.Lehr"
	person := admin.do("POST", settings+"/person", config).(map[string]any)
	expect(person["role"], "teacher")
	expect(person["name"], "Lena Lehr")
	config["login"] = "*"
	admin.refused("ldap-nobody", "POST", settings+"/person", config)

	// In the same form as always.
	login := func(b *browser, login, password string) any {
		t.Helper()
		return b.do("POST", "/api/login", fields{"login": login, "password": password}).(map[string]any)["pending"]
	}
	student := s.browser()
	student.refused("login-wrong", "POST", "/api/login", fields{"login": "mira.muster", "password": "falsch"})
	student.refused("login-wrong", "POST", "/api/login", fields{"login": "mira.muster", "password": ""})
	student.refused("login-wrong", "POST", "/api/login", fields{"login": "*", "password": "mira-passwort"})
	login(student, " Mira.Muster ", "mira-passwort")
	me := student.me()
	if me["login"] != "mira.muster" || me["role"] != "student" || me["hasPassword"] != false || me["external"].([]any)[0] != "ldap" {
		t.Fatal(me)
	}
	// With a new name and login it is still the same person.
	mira.dn, mira.attributes["uid"], mira.attributes["cn"] = "uid=mira,ou=umgezogen,dc=schule", "mira.neu", "Mira Neu"
	again := s.browser()
	login(again, "mira.neu", "mira-passwort")
	expect(again.me()["id"], me["id"])
	expect(again.me()["name"], "Mira Neu")
	expect(again.me()["login"], "mira.neu")

	b := s.browser()
	login(b, "lena.lehr", "lena-passwort")
	expect(b.me()["role"], "teacher")
	s.browser().refused("signin-role", "POST", "/api/login", fields{"login": "eva", "password": "eva-passwort"})

	// Passwords of Brownie still hold. The name of an account is no proof that it is one's own.
	login(s.browser(), "tom.test", secret)
	other := s.browser()
	expect(login(other, "tom.test", "tom-passwort"), true)
	if other.me() != nil {
		t.Fatal("logged in without the password")
	}
	other.do("POST", "/api/signin/pending", fields{"login": "tom.test", "password": secret})
	expect(other.me()["id"], teacher.me()["id"])
	third := s.browser()
	expect(login(third, "tom.test", "tom-passwort"), nil)
	expect(third.me()["id"], teacher.me()["id"])

	// From the menu, for who is logged in.
	ben, _ := s.person(admin, "Ben Beispiel", "student")
	const connect = "/api/signin/ldap/connect"
	s.browser().refused("login", "POST", connect, fields{"login": "eva", "password": "eva-passwort"})
	ben.refused("login-wrong", "POST", connect, fields{"login": "eva", "password": "falsch"})
	ben.refused("signin-other-account", "POST", connect, fields{"login": "tom.test", "password": "tom-passwort"})
	ben.do("POST", connect, fields{"login": "eva", "password": "eva-passwort"})
	expect(ben.me()["name"], "Eva Eltern")
	admin.do("DELETE", "/api/users/"+ben.me()["id"].(string)+"/identities?kind=iserv", nil) // which there is none of

	// Guessing is slowed down, whoever would check the password.
	for range freeAttempts {
		s.browser().refused("login-wrong", "POST", "/api/login", fields{"login": "lena.lehr", "password": "falsch"})
	}
	s.browser().refused("slow-down", "POST", "/api/login", fields{"login": "lena.lehr", "password": "lena-passwort"})

	// Without the directory, only the passwords of Brownie are left.
	config["address"], config["secret"], config["active"] = "127.0.0.1:1", "geheim", false
	admin.do("PUT", settings, config)
	s.browser().refused("login-wrong", "POST", "/api/login", fields{"login": "tom.test", "password": "tom-passwort"})
	if _, err := s.s.db.Exec(`UPDATE sign_ins SET active = 1`); err != nil {
		t.Fatal(err)
	}
	s.browser().refused("ldap-unreachable", "POST", "/api/login", fields{"login": "mira.neu", "password": "mira-passwort"})
	login(s.browser(), "tom.test", secret)
}
