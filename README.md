# Brownie

Browser-Native IDE for Education: a Java IDE for schools that runs
entirely in the browser. It works like [BlueJ](https://www.bluej.org): a class diagram,
objects you create and call with a click, and an editor. Java itself runs in the page, on
OpenJDK compiled to WebAssembly ([browser-jvm](https://github.com/PhiTux/browser-jvm)).
Nothing has to be installed, and no server runs the pupils' code.

*Eine Java-IDE für die Schule, die ganz im Browser läuft und wie BlueJ funktioniert.
Oberfläche auf Deutsch und Englisch. Stand und Pläne stehen in [CLAUDE.md](CLAUDE.md).*

## What works

- Class diagram with inheritance, interfaces and uses; classes can be moved, created, renamed
- Editor with compiler messages below the line they are about
- Suggestions while typing, with parameters, documentation and imports, also in code that does
  not compile yet
- Objects: constructors, methods with parameters, fields, exceptions with a link to the line
- `main`, input and output, Swing windows, stopping endless loops
- Opening BlueJ projects (ZIP) and saving them again, with the places in the diagram and with
  libraries (`+libs/*.jar`)
- Projects are kept in the browser, without an account
- With an account they are on the server: in folders, open on several devices at once, and
  with a history to compare and to go back to
- Teachers create the pupils' accounts, one by one or from a list
- Courses with a code to join, and assignments made of a template, a solution and JUnit tests
  (JUnit 6 and 4). Students see which tests pass and the teacher's hints, never the tests.
  All tests run in the browser; teachers can run them again after the working time

- Teachers see code during the working time only after the student has allowed it or invited
  them. Then both write in the same project, with each other's cursors, until it ends

## Run it

```sh
docker build -t brownie .
docker run -d --name brownie -p 8080:8080 -v brownie:/data brownie
docker logs brownie      # shows the code for the first account
```

Then open <http://localhost:8080/#/setup> and create the first account with that code. The
app works without an account too, projects then stay in the browser.

For any other address than localhost, browsers require HTTPS, so put a reverse proxy in front.
It has to pass on the `Host` header and WebSocket connections (`/api/`). A finished image is
at `ghcr.io/phitux/brownie-ide`.

Everything is in the volume `/data`: `brownie.db` (SQLite) with accounts and projects, and
`repos` with a Git repository per project. To back it up, stop the container and copy the
directory. With `-e BROWNIE_DATA=` there are no accounts at all.

## Develop

Needs Node.js 22 or newer and Go 1.27 or newer. Node.js is only used for building.

```sh
cd web
npm install
npm run runtime     # downloads the Java runtime (40 MB)
npm run dev         # http://localhost:5173
(cd ../server && go run . -data ../data)    # for accounts, next to it

npm run check       # types
npm test            # logic
npm run build && npm run e2e    # the finished app in Chromium and Firefox
cd ../server && go test ./...
```

`web/runtime.lock.json` holds the checksums of the runtime. If `npm run runtime` reports
other ones, a new runtime was published: `node scripts/runtime.mjs --update` takes it over.

## License

[AGPL-3.0-or-later](LICENSE). The Java runtime is a separate work, OpenJDK under GPLv2 with
the Classpath Exception; its source is at [PhiTux/browser-jvm](https://github.com/PhiTux/browser-jvm).
The fonts Instrument Sans and JetBrains Mono are under the SIL Open Font License.

JUnit is under the EPL-2.0 (see `web/static/junit/README.txt`).

Brownie is not affiliated with BlueJ or Oracle.
