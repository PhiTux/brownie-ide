// Brownie's server. It delivers the web app, which is all there is to do as
// long as projects live in the browser.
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
	flag.Parse()

	files, err := fs.Sub(embedded, "www")
	if *www != "" {
		files = os.DirFS(*www)
	}
	if err != nil {
		log.Fatal(err)
	}
	site, err := newSite(files)
	if err != nil {
		log.Fatal(err)
	}

	server := &http.Server{Addr: *addr, Handler: site, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
	}()
	log.Printf("listening on %s", *addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
