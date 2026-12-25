package main

import (
	"cmp"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-ldap/ldap/v3"
)

// Logging in with the password of the school's directory (LDAP), such as Active
// Directory or OpenLDAP. It is typed into the same form as one of Brownie's own.
//
// An account that may only read looks for the person. Then the directory itself
// checks the password, by logging in as the person ("bind").
//
// Which kind of directory it is does not have to be set: Active Directory says
// so itself. All others are asked in a way that suits OpenLDAP, 389 Directory
// Server, FreeIPA and eDirectory.

const ldapKind = "ldap"

type ldapConfig struct {
	Address  string `json:"address"`  // "dc1.schule.local:636"
	Security string `json:"security"` // "tls", "starttls" or "none"
	// PEM. For servers whose certificate no public authority has signed: that of the authority or of the server.
	Certificate string `json:"certificate"`
	// The account that looks for people. Without one, it is done anonymously.
	User   string `json:"user"`
	Secret string `json:"secret"`
	// Where the people are, "" for everywhere.
	Base string `json:"base"`
	// What people type as their login, "" for the usual one.
	Attribute string `json:"attribute"`
	// Groups, or the units people are in. Without any for students, everybody who is no teacher is one.
	Teachers []string `json:"teachers"`
	Students []string `json:"students"`
}

func ldapFailed(code, detail string, args ...any) error {
	return &signInError{ldapKind, code, fmt.Sprintf(detail, args...)}
}

const ldapTime = 8 * time.Second

// ---- connection ----

type directory struct {
	*ldap.Conn
	config *ldapConfig
	active bool     // Active Directory
	roots  []string // the names that everything in it ends with
	bases  []string // where to look for people
}

// certificates reads those in the settings.
func (config *ldapConfig) certificates() (list []*x509.Certificate, err error) {
	for rest := []byte(config.Certificate); ; {
		var block *pem.Block
		if block, rest = pem.Decode(rest); block == nil {
			break
		}
		certificate, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return nil, err
		}
		list = append(list, certificate)
	}
	if len(list) == 0 && strings.TrimSpace(config.Certificate) != "" {
		return nil, errors.New("no PEM")
	}
	return list, nil
}

// tls trusts the authorities of the system and the certificates in the
// settings. If the server has exactly one of these, its name doesn't matter.
func (config *ldapConfig) tls() (*tls.Config, error) {
	trusted, err := config.certificates()
	if err != nil {
		return nil, ldapFailed("ldap-certificate", "%v", err)
	}
	host, _, _ := net.SplitHostPort(config.Address)
	return &tls.Config{
		ServerName:         host,
		InsecureSkipVerify: true, // because VerifyConnection does it
		VerifyConnection: func(state tls.ConnectionState) error {
			leaf := state.PeerCertificates[0]
			if slices.ContainsFunc(trusted, leaf.Equal) {
				return nil
			}
			roots, err := x509.SystemCertPool()
			if err != nil {
				roots = x509.NewCertPool()
			}
			for _, certificate := range trusted {
				roots.AddCert(certificate)
			}
			between := x509.NewCertPool()
			for _, certificate := range state.PeerCertificates[1:] {
				between.AddCert(certificate)
			}
			if _, err := leaf.Verify(x509.VerifyOptions{DNSName: host, Roots: roots, Intermediates: between}); err != nil {
				return &tls.CertificateVerificationError{UnverifiedCertificates: state.PeerCertificates, Err: err}
			}
			return nil
		},
	}, nil
}

func (config *ldapConfig) dial(secure *tls.Config) (*ldap.Conn, error) {
	scheme := "ldap://"
	if config.Security == "tls" {
		scheme = "ldaps://"
	}
	conn, err := ldap.DialURL(scheme+config.Address, ldap.DialWithTLSDialer(secure, &net.Dialer{Timeout: ldapTime}))
	if err == nil {
		conn.SetTimeout(ldapTime)
		if config.Security == "starttls" {
			if err = conn.StartTLS(secure); err != nil {
				_ = conn.Close()
			}
		}
	}
	if err == nil {
		return conn, nil
	}
	var untrusted *tls.CertificateVerificationError
	if errors.As(err, &untrusted) || strings.Contains(err.Error(), "x509: ") {
		return nil, ldapFailed("ldap-certificate", "%v", err)
	}
	return nil, ldapFailed("ldap-unreachable", "%v", err)
}

// open connects, logs in as the account that looks for people, and finds out
// what kind of directory it is.
func (config *ldapConfig) open(ctx context.Context) (*directory, error) {
	secure, err := config.tls()
	if err != nil {
		return nil, err
	}
	conn, err := config.dial(secure)
	if err != nil {
		return nil, err
	}
	d := &directory{Conn: conn, config: config}
	context.AfterFunc(ctx, func() { _ = conn.Close() })
	if err := d.login(); err != nil {
		_ = d.Close()
		return nil, err
	}
	answer, err := d.Search(ldap.NewSearchRequest("", ldap.ScopeBaseObject, ldap.NeverDerefAliases, 1, 0, false, "(objectClass=*)",
		[]string{"namingContexts", "defaultNamingContext", "supportedCapabilities"}, nil))
	if err == nil && len(answer.Entries) == 1 {
		root := answer.Entries[0]
		d.active = slices.Contains(root.GetEqualFoldAttributeValues("supportedCapabilities"), "1.2.840.113556.1.4.800")
		if base := root.GetEqualFoldAttributeValue("defaultNamingContext"); base != "" {
			d.roots = []string{base}
		} else {
			d.roots = slices.DeleteFunc(root.GetEqualFoldAttributeValues("namingContexts"), func(name string) bool {
				return name == "" || strings.HasPrefix(strings.ToLower(name), "cn=")
			})
		}
	}
	d.bases = d.roots
	if config.Base != "" {
		d.bases = []string{config.Base}
	}
	if len(d.bases) == 0 {
		_ = d.Close()
		return nil, ldapFailed("ldap-base", "the server does not say where to search")
	}
	return d, nil
}

// login is that of the account that looks for people.
func (d *directory) login() (err error) {
	if d.config.User == "" {
		err = d.UnauthenticatedBind("")
	} else {
		err = d.Bind(d.config.User, d.config.Secret)
	}
	if ldap.IsErrorAnyOf(err, ldap.LDAPResultInvalidCredentials, ldap.LDAPResultInvalidDNSyntax, ldap.LDAPResultNoSuchObject, ldap.LDAPResultInappropriateAuthentication) {
		return ldapFailed("ldap-user", "%v", err)
	} else if ldap.IsErrorAnyOf(err, ldap.LDAPResultStrongAuthRequired, ldap.LDAPResultConfidentialityRequired) {
		return ldapFailed("ldap-encryption", "%v", err)
	} else if err != nil {
		return ldapFailed("ldap-unreachable", "logging in: %v", err)
	}
	return nil
}

// ---- people ----

// By which the directory itself knows people, even with a new name.
var ldapIDs = []string{"objectGUID", "entryUUID", "ipaUniqueID", "nsUniqueId", "GUID", "uuid"}

func (d *directory) attribute() string {
	usual := "uid"
	if d.active {
		usual = "sAMAccountName"
	}
	return cmp.Or(d.config.Attribute, usual)
}

// people is the filter for those with the login, or for everybody.
func (d *directory) people(login string) string {
	value := "*"
	if login != "" {
		value = ldap.EscapeFilter(login)
	}
	filter := "(" + d.attribute() + "=" + value + ")"
	if !d.active {
		return filter
	}
	if login != "" && d.config.Attribute == "" {
		filter = "(|" + filter + "(userPrincipalName=" + value + "))"
	}
	return "(&(objectCategory=person)(objectClass=user)" + filter + ")"
}

// find returns nobody and no error if there is no such person.
func (d *directory) find(login string) (*ldap.Entry, error) {
	var found []*ldap.Entry
	for _, base := range d.bases {
		answer, err := d.Search(ldap.NewSearchRequest(base, ldap.ScopeWholeSubtree, ldap.NeverDerefAliases, 2, int(ldapTime.Seconds()), false, d.people(login),
			append([]string{d.attribute(), "uid", "displayName", "givenName", "sn", "cn", "memberOf", "gidNumber"}, ldapIDs...), nil))
		// Too many are no failure when asking for anybody.
		if err != nil && !ldap.IsErrorWithCode(err, ldap.LDAPResultSizeLimitExceeded) {
			return nil, ldapFailed("ldap-base", "searching in %q: %v", base, err)
		}
		if answer != nil {
			found = append(found, answer.Entries...)
		}
	}
	if len(found) == 0 {
		return nil, nil
	}
	if login != "" && len(found) > 1 {
		return nil, ldapFailed("signin-failed", "there are several with the login %q, such as %s and %s", login, found[0].DN, found[1].DN)
	}
	return found[0], nil
}

// visitorOf doesn't know the role, for which the groups have to be asked for.
func (d *directory) visitorOf(e *ldap.Entry) *visitor {
	p := &visitor{kind: ldapKind, login: e.GetEqualFoldAttributeValue(d.attribute())}
	first, last := e.GetEqualFoldAttributeValue("givenName"), e.GetEqualFoldAttributeValue("sn")
	both := ""
	if first != "" && last != "" {
		both = first + " " + last
	}
	p.name = cmp.Or(e.GetEqualFoldAttributeValue("displayName"), both, e.GetEqualFoldAttributeValue("cn"), p.login)
	for _, id := range ldapIDs {
		if value := e.GetEqualFoldRawAttributeValue(id); len(value) > 0 {
			// Some are text, others are not.
			p.subjects = []string{strings.ToLower(id) + ":" + hex.EncodeToString(value)}
			break
		}
	}
	if p.subjects == nil {
		p.subjects = []string{"dn:" + normalDN(e.DN)}
	}
	return p
}

// normalDN makes names comparable: "OU=Lehrer, DC=schule" is "ou=lehrer,dc=schule".
func normalDN(name string) string {
	parsed, err := ldap.ParseDN(name)
	if err != nil {
		return strings.ToLower(name)
	}
	return strings.ToLower(parsed.String())
}

// groups returns the names of the groups of a person, short and in full, and
// those of the units the person is in.
func (d *directory) groups(e *ldap.Entry) ([]string, error) {
	var names []string
	add := func(name string) {
		if name != "" && !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	addGroup := func(dn string) {
		if parsed, err := ldap.ParseDN(dn); err == nil && len(parsed.RDNs) > 0 {
			add(parsed.RDNs[0].Attributes[0].Value)
		}
		add(normalDN(dn))
	}
	for _, dn := range e.GetEqualFoldAttributeValues("memberOf") {
		addGroup(dn)
	}
	dn := ldap.EscapeFilter(e.DN)
	// With the groups that these groups are in.
	filter := "(member:1.2.840.113556.1.4.1941:=" + dn + ")"
	if !d.active {
		filter = "(|(member=" + dn + ")(uniqueMember=" + dn + ")"
		if uid := e.GetEqualFoldAttributeValue("uid"); uid != "" {
			filter += "(memberUid=" + ldap.EscapeFilter(uid) + ")"
		}
		if id := e.GetEqualFoldAttributeValue("gidNumber"); id != "" {
			filter += "(&(objectClass=posixGroup)(gidNumber=" + ldap.EscapeFilter(id) + "))"
		}
		filter += ")"
	}
	// The groups may be elsewhere than the people.
	places := d.roots
	if len(places) == 0 {
		places = d.bases
	}
	for _, place := range places {
		answer, err := d.Search(ldap.NewSearchRequest(place, ldap.ScopeWholeSubtree, ldap.NeverDerefAliases, 0, int(ldapTime.Seconds()), false, filter, []string{"cn"}, nil))
		if err != nil && !ldap.IsErrorAnyOf(err, ldap.LDAPResultNoSuchObject, ldap.LDAPResultSizeLimitExceeded) {
			return nil, ldapFailed("signin-failed", "searching for groups in %q: %v", place, err)
		}
		if answer != nil {
			for _, group := range answer.Entries {
				addGroup(group.DN)
				add(group.GetEqualFoldAttributeValue("cn"))
			}
		}
	}
	if parsed, err := ldap.ParseDN(e.DN); err == nil {
		for i := 1; i < len(parsed.RDNs); i++ {
			name := func(end int) string { return strings.ToLower((&ldap.DN{RDNs: parsed.RDNs[i:end]}).String()) }
			if own := name(i + 1); !strings.HasPrefix(own, "dc=") { // which everybody is in
				add(own)
				add(name(len(parsed.RDNs)))
			}
		}
	}
	return names, nil
}

func (config *ldapConfig) roleOf(groups []string) string {
	normal := func(names []string) []string {
		list := []string{}
		for _, name := range names {
			if strings.Contains(name, "=") {
				name = normalDN(name)
			}
			list = append(list, name)
		}
		return list
	}
	return roleOf(groups, normal(config.Teachers), normal(config.Students))
}

// check has the directory check the password. wrong: it is not right, or the
// account may not log in.
func (d *directory) check(e *ldap.Entry, password string) (wrong bool, err error) {
	err = d.Bind(e.DN, password)
	switch {
	case err == nil:
		return false, nil
	// Active Directory says that only if the password is right: expired, or to be changed first.
	case ldap.IsErrorWithCode(err, ldap.LDAPResultInvalidCredentials) && (strings.Contains(err.Error(), "data 532") || strings.Contains(err.Error(), "data 773")):
		return true, refuse(http.StatusForbidden, "ldap-expired")
	case ldap.IsErrorAnyOf(err, ldap.LDAPResultInvalidCredentials, ldap.LDAPResultInappropriateAuthentication, ldap.LDAPResultUnwillingToPerform, ldap.LDAPResultInsufficientAccessRights, ldap.LDAPResultConstraintViolation, ldap.LDAPResultNoSuchObject):
		return true, nil
	}
	return false, ldapFailed("ldap-unreachable", "checking a password: %v", err)
}

// ---- logging in ----

// ldap returns the settings, or nil if there are none.
func (s *Server) ldap() (config *ldapConfig, active bool, err error) {
	config = new(ldapConfig)
	known, active, err := s.signIn(ldapKind, config)
	if !known {
		config = nil
	}
	return config, active, err
}

// askLDAP returns who it is, or nil if the login or password is wrong.
func (s *Server) askLDAP(ctx context.Context, config *ldapConfig, login, password string) (*visitor, error) {
	// Without a password, many servers say yes to everything.
	if login == "" || password == "" {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 3*ldapTime)
	defer cancel() // closes the connection too
	d, err := config.open(ctx)
	if err != nil {
		return nil, err
	}
	entry, err := d.find(login)
	if err != nil || entry == nil {
		return nil, err
	}
	if wrong, err := d.check(entry, password); err != nil || wrong {
		return nil, err
	}
	p := d.visitorOf(entry)
	if user, err := identified(s.db, p); err != nil || user != "" {
		return p, err // the role only counts for a new account
	}
	// The person may not be allowed to see the groups.
	if err := d.login(); err != nil {
		return nil, err
	}
	groups, err := d.groups(entry)
	if err != nil {
		return nil, err
	}
	p.role, p.rawRoles = config.roleOf(groups), strings.Join(groups, "; ")
	return p, nil
}

// checkAnywhere returns whose login and password these are: an account, for a
// password of Brownie, or somebody from the directory.
func (s *Server) checkAnywhere(ctx context.Context, login, password string) (id string, p *visitor, err error) {
	login = normalLogin(login)
	if !s.attempts.allowed(login) {
		return "", nil, refuse(http.StatusTooManyRequests, "slow-down")
	}
	defer func() { s.attempts.record(login, err == nil) }()
	id, wrong := s.ownLogin(login, password)
	var known *apiError
	if wrong == nil || !errors.As(wrong, &known) {
		return id, nil, wrong
	}
	config, active, err := s.ldap()
	if err != nil {
		return "", nil, err
	}
	if active {
		if p, err = s.askLDAP(ctx, config, login, password); err != nil {
			return "", nil, s.explained(err)
		}
	}
	if p == nil {
		return "", nil, wrong
	}
	return "", p, nil
}

// ---- settings ----

// cleanLDAP checks what administrators have typed. Without a new secret, the
// old one holds, but only for the same server and account.
func cleanLDAP(in, old *ldapConfig) error {
	address := strings.ToLower(strings.TrimSpace(in.Address))
	if rest, found := strings.CutPrefix(address, "ldaps://"); found {
		address, in.Security = rest, "tls"
	}
	address = strings.TrimSuffix(strings.TrimPrefix(address, "ldap://"), "/")
	port := "389"
	switch in.Security {
	case "tls":
		port = "636"
	case "starttls", "none":
	default:
		return errInvalid
	}
	if host, own, err := net.SplitHostPort(address); err == nil {
		address, port = host, own
	}
	address = strings.Trim(address, "[]")
	if address == "" || port == "" || strings.ContainsAny(address, "/@ ?#") || strings.Trim(port, "0123456789") != "" {
		return refuse(http.StatusBadRequest, "ldap-address")
	}
	in.Address = net.JoinHostPort(address, port)
	in.User, in.Base, in.Attribute, in.Certificate = strings.TrimSpace(in.User), strings.TrimSpace(in.Base), strings.TrimSpace(in.Attribute), strings.TrimSpace(in.Certificate)
	if strings.Trim(strings.ToLower(in.Attribute), "abcdefghijklmnopqrstuvwxyz0123456789-") != "" {
		return refuse(http.StatusBadRequest, "ldap-attribute")
	}
	in.Teachers, in.Students = cleanRoles(in.Teachers), cleanRoles(in.Students)
	if in.User == "" {
		in.Secret = ""
	} else if in.Secret == "" {
		// Nor less protected than before.
		if old == nil || old.Secret == "" || old.Address != in.Address || old.User != in.User || old.Security != in.Security || old.Certificate != in.Certificate {
			return refuse(http.StatusBadRequest, "ldap-secret")
		}
		in.Secret = old.Secret
	}
	return nil
}

func (s *Server) ldapRoutes() {
	const settings = "/api/settings/ldap"

	s.handle("GET "+settings, admins, func(c *call) (any, error) {
		config, active, err := s.ldap()
		if err != nil {
			return nil, err
		}
		if config == nil {
			config = &ldapConfig{Security: "tls", Teachers: []string{}, Students: []string{}}
		}
		last := s.signIns.lastProblem(ldapKind)
		// The secret itself is never shown again.
		return fields{"active": active, "address": config.Address, "security": config.Security, "certificate": config.Certificate, "user": config.User, "hasSecret": config.Secret != "",
			"base": config.Base, "attribute": config.Attribute, "teachers": config.Teachers, "students": config.Students, "problem": last.detail, "problemTime": last.time}, nil
	})

	read := func(c *call, into any, config *ldapConfig) error {
		if err := c.read(into); err != nil {
			return err
		}
		old, _, err := s.ldap()
		if err != nil {
			return err
		}
		return cleanLDAP(config, old)
	}

	s.handle("PUT "+settings, admins, func(c *call) (any, error) {
		var in struct {
			ldapConfig
			Active bool `json:"active"`
		}
		if err := read(c, &in, &in.ldapConfig); err != nil {
			return nil, err
		}
		if in.Active {
			ctx, cancel := context.WithTimeout(c.Context(), 3*ldapTime)
			defer cancel()
			d, err := in.open(ctx)
			if err != nil {
				return nil, s.explained(err)
			}
			if anybody, err := d.find(""); err != nil {
				return nil, s.explained(err)
			} else if anybody == nil {
				return nil, s.explained(ldapFailed("ldap-empty", "nobody found in %s with %s", strings.Join(d.bases, "; "), d.people("")))
			}
		}
		return ok, s.saveSignIn(ldapKind, in.Active, in.ldapConfig)
	})

	// What the directory says about somebody, to try the settings before they are saved.
	s.handle("POST "+settings+"/person", admins, func(c *call) (any, error) {
		var in struct {
			ldapConfig
			Login string `json:"login"`
		}
		if err := read(c, &in, &in.ldapConfig); err != nil {
			return nil, err
		}
		login := normalLogin(in.Login)
		if login == "" {
			return nil, errInvalid
		}
		ctx, cancel := context.WithTimeout(c.Context(), 3*ldapTime)
		defer cancel()
		d, err := in.open(ctx)
		if err != nil {
			return nil, s.explained(err)
		}
		entry, err := d.find(login)
		if err != nil {
			return nil, s.explained(err)
		}
		if entry == nil {
			return nil, refuse(http.StatusNotFound, "ldap-nobody")
		}
		groups, err := d.groups(entry)
		if err != nil {
			return nil, s.explained(err)
		}
		p := d.visitorOf(entry)
		return fields{"dn": entry.DN, "name": p.name, "login": p.login, "role": in.roleOf(groups), "groups": groups}, nil
	})

	// The certificate that the server has, whoever it is from, to trust it by hand.
	s.handle("POST "+settings+"/certificate", admins, func(c *call) (any, error) {
		var in ldapConfig
		if err := c.read(&in); err != nil {
			return nil, err
		}
		in.User, in.Secret, in.Certificate = "", "", "" // none of it is sent
		if err := cleanLDAP(&in, nil); err != nil {
			return nil, err
		}
		if in.Security == "none" {
			return nil, errInvalid
		}
		var seen *x509.Certificate
		conn, err := in.dial(&tls.Config{InsecureSkipVerify: true, VerifyConnection: func(state tls.ConnectionState) error {
			seen = state.PeerCertificates[0]
			return nil
		}})
		if err != nil {
			return nil, s.explained(err)
		}
		_ = conn.Close()
		sum := sha256.Sum256(seen.Raw)
		return fields{"certificate": string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: seen.Raw})), "subject": seen.Subject.String(), "issuer": seen.Issuer.String(),
			"until": seen.NotAfter.UnixMilli(), "fingerprint": strings.ToUpper(hex.EncodeToString(sum[:]))}, nil
	})

	// From the menu, for who is logged in.
	s.handle("POST /api/signin/ldap/connect", loggedIn, func(c *call) (any, error) {
		var in struct{ Login, Password string }
		if err := c.read(&in); err != nil {
			return nil, err
		}
		config, active, err := s.ldap()
		if err != nil {
			return nil, err
		}
		if !active {
			return nil, refuse(http.StatusNotFound, "signin-off")
		}
		login := normalLogin(in.Login)
		if !s.attempts.allowed(login) {
			return nil, refuse(http.StatusTooManyRequests, "slow-down")
		}
		p, err := s.askLDAP(c.Context(), config, login, in.Password)
		s.attempts.record(login, p != nil)
		if err != nil {
			return nil, s.explained(err)
		}
		if p == nil {
			return nil, refuse(http.StatusForbidden, "login-wrong")
		}
		return ok, s.inTx(func(tx *sql.Tx) error { return connect(tx, p, c.user.ID) })
	})
}
