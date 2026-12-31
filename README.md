# Brownie

[![Version](https://img.shields.io/github/v/tag/PhiTux/brownie-ide?sort=semver&label=Version)](https://github.com/PhiTux/brownie-ide/tags)

**Brow**ser-**N**ative **I**DE for **E**ducation: an IDE for Java and Python for schools that runs
entirely in the browser. For Java it works like [BlueJ](https://www.bluej.org): a class diagram,
objects you create and call with a click, and an editor. For Python there are files and a console.
Both languages run in the page, compiled to WebAssembly: Java on OpenJDK
([browser-jvm](https://github.com/PhiTux/browser-jvm)), Python on [Pyodide](https://pyodide.org).
Nothing has to be installed, and no server runs the pupils' code.

*Eine IDE für Java (wie BlueJ) und Python für die Schule, die ganz im Browser läuft.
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
- Python: programs of several files, a console (`>>>`), input, files that programs write, plots,
  windows and sound with pygame, windows with tkinter, drawing with turtle, and all [packages of Pyodide](https://pyodide.org/en/stable/usage/packages-in-pyodide.html),
  which are loaded when a program imports them; other pure Python ones with a `requirements.txt`
- A debugger for both languages that goes through a run forwards and backwards
- Projects are kept in the browser, without an account
- With an account they are on the server: in folders, open on several devices at once, and
  with a history to compare and to go back to
- Teachers create the pupils' accounts, one by one or from a list
- Logging in with the school's IServ or directory (LDAP: Active Directory, OpenLDAP and others), in
  addition to the accounts with a password. Administrators set it up in the app, under Accounts (Konten)
- Courses with a code to join, and assignments made of a template, a solution and JUnit tests
  (JUnit 6 and 4). Students see which tests pass and the teacher's hints, never the tests.
  All tests run in the browser; teachers can run them again after the working time

- Teachers see code during the working time only after the student has allowed it or invited
  them. Then both write in the same project, with each other's cursors, until it ends
- In software projects, a kind of assignment, students invite each other and write together

## Run it

With [docker-compose.yml](docker-compose.yml) in a directory of its own:

```sh
docker compose up -d
docker compose logs      # shows the code for the first account
```

Then open <http://localhost:8080/#/setup> and create the first account with that code. The
app works without an account too, projects then stay in the browser.

For any other address than localhost, browsers require HTTPS, so put a reverse proxy in front.
It has to pass on the `Host` header, `X-Forwarded-Proto` and WebSocket connections (`/api/`). Finished images
are at `ghcr.io/phitux/brownie-ide`, `latest` is the latest version. To build one yourself:
`docker build -t brownie .`

Everything is in the volume `/data`: `brownie.db` (SQLite) with accounts and projects, and
`repos` with a Git repository per project. To back it up, stop the container and copy the
directory. With `BROWNIE_DATA` set to nothing there are no accounts at all.

To have the data in a directory next to `docker-compose.yml` instead of a volume managed by
Docker, replace `data:/data` there with `./data:/data` and remove the `volumes:` block at the
end. Brownie runs as the user 65534, not as root, and has to own the directory:

```sh
docker compose down
mkdir -p data
# Only if there are accounts and projects already: copy them from the volume.
docker run --rm -v brownie:/from:ro -v "$PWD/data":/to alpine cp -a /from/. /to/
sudo chown -R 65534:65534 data
docker compose up -d
```

Without the right owner, Brownie stops with `the data directory /data can't be used`. To own the
directory yourself, add `user: "1000:1000"` to the service, with your numbers from `id -u` and
`id -g`, and use the same ones for `chown`.

Packages for Python that are not part of Brownie, such as numpy, are fetched by the server from
jsDelivr when somebody first needs them, checked and kept in `/data/packages`. A server without access to the
internet can take them from a directory: unpack the full distribution of the
[release of Pyodide](https://github.com/pyodide/pyodide/releases) named in `web/python.lock.json`, and set
`BROWNIE_PACKAGES` to where it is.

To update: `docker compose pull && docker compose up -d`. Versions can be left out.
If the database has to be changed for that, a copy of it goes into `backups` first, of which the
last five are kept. An older image does not start with a newer database. To go back, stop the
container, delete `brownie.db-wal` and `brownie.db-shm`, put the copy in the place of
`brownie.db`, and start the older image. What was done since the update is lost then.

### Without Docker

Node.js 22 or newer and Go 1.27 or newer build one file that has everything in it:

```sh
cd web
npm ci
npm run program                          # makes server/brownie
../server/brownie -data /srv/brownie     # port 8080, or -addr :9000
```

Only that file is needed to run it, neither Node.js nor Go. The code for the first account is
in its output. For another system, set `GOOS` and `GOARCH` (`GOOS=linux GOARCH=arm64 npm run program`).
To keep it running on a Linux server, put this in `/etc/systemd/system/brownie.service`, then
`systemctl enable --now brownie`; `journalctl -u brownie` shows the code:

```ini
[Service]
ExecStart=/usr/local/bin/brownie -addr localhost:8080 -data /var/lib/brownie
DynamicUser=yes
StateDirectory=brownie
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

## Develop

Needs Node.js 22 or newer and Go 1.27 or newer. Node.js is only used for building.

```sh
cd web
npm install
npm run dev         # https://localhost:5173, with the server next to it

npm run check       # types
npm test            # logic
npm run build && npm run e2e    # the finished app in Chromium and Firefox
cd ../server && go test ./...
```

`npm run dev` shows changes to the web app at once; after changes to the server, start it again.
The first time, it downloads Java (40 MB) and Python (17 MB) and shows the code for the first account,
to enter at <https://localhost:5173/#/setup>. Accounts and projects are in `data`; delete that
directory to begin anew. `npm run dev:web` runs the web app alone, without Go and accounts.

`web/runtime.lock.json` holds the checksums of the runtime. If `npm run runtime` reports
other ones, a new runtime was published: `node scripts/runtime.mjs --update` takes it over.
`web/python.lock.json` is the same for Python, with `npm run python`.

`web/tk/tkinter.zip` is Tk for Python, built from the sources next to it. After a change there, or with
another version of Pyodide: `web/tk/build.sh <directory>` (Linux).

## License

[AGPL-3.0-or-later](LICENSE). The Java runtime is a separate work, OpenJDK under GPLv2 with
the Classpath Exception; its source is at [PhiTux/browser-jvm](https://github.com/PhiTux/browser-jvm).
Pyodide is under the MPL-2.0, its packages have licenses of their own, pygame-ce the LGPL-2.1.
`web/tk` builds Tcl/Tk for WebAssembly, which its authors allow under a license like BSD's, with `tkinter`
and `turtle` of Python (PSF license). Their licenses are in `web/tk/tkinter.zip`.
The fonts Instrument Sans and JetBrains Mono are under the SIL Open Font License.

JUnit is under the EPL-2.0 (see `web/static/junit/README.txt`).

Brownie is not affiliated with BlueJ or Oracle.
