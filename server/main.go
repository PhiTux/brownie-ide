// Samba makes such certificates for its Active Directory, see ldap.go.
//
//go:debug x509negativeserial=1

// Brownie's server. It delivers the web app and, with a data directory, keeps
// accounts and their projects. It never runs anybody's Java code.
package main

import (
	"context"
	"embed"
	"errors"
	"flag"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// Filled from web/build before the server is built, see the Dockerfile.
//
//go:embed all:www
var embedded embed.FS

func main() {
	addr := flag.String("addr", ":8080", "address to listen on")
	www := flag.String("www", "", "directory with the web app, instead of the built-in one")
	data := flag.String("data", os.Getenv("BROWNIE_DATA"), "directory for accounts and projects; without it, projects stay in the browser")
	packages := flag.String("packages", os.Getenv("BROWNIE_PACKAGES"), "directory or URL with the packages for Python, instead of where Pyodide has them")
	api := flag.Bool("api", false, "without the web app, for development: Vite delivers it")
	flag.Parse()

	files, err := fs.Sub(embedded, "www")
	if *www != "" {
		files = os.DirFS(*www)
	}
	if err != nil {
		log.Fatal(err)
	}
	site := http.NotFoundHandler()
	if !*api {
		if site, err = newSite(files); err != nil {
			log.Fatal(err)
		}
	}

	handler := site
	var brownie *Server
	if *data != "" {
		if brownie, err = newServer(*data); err != nil {
			log.Fatal(err)
		}
		if brownie.setup != "" {
			log.Printf("no accounts yet: open the web app with /#/setup and enter the code %s", brownie.setup)
		}
		handler = brownie.with(handler)
	}
	// Also without accounts.
	handler = withPackages(handler, files, *packages, *data)

	server := &http.Server{Addr: *addr, Handler: handler, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		<-ctx.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		// The open projects first: their connections would keep the server up.
		if brownie != nil {
			brownie.close(ctx)
		}
		_ = server.Shutdown(ctx)
	}()
	log.Printf("listening on %s", *addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	<-stopped
}
