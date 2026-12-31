# Brownie: Projektplan

IDE für Java (wie BlueJ) und Python für Schulen im Browser. Diese Datei hält Entscheidungen und Stand fest,
bei Fortschritt den Abschnitt „Stand“ aktualisieren. Die Java-Laufzeit entsteht in
`PhiTux/browser-jvm` und kennt weder Nutzer noch BlueJ-Format.

## Entscheidungen

- Ohne Anmeldung nutzbar, Projekte liegen dann nur im Browser. Mit Anmeldung später mehr.
- Lizenz AGPLv3. Der Server führt nie Schülercode aus.
- Der Projektinhaber testet und entscheidet, die Entwicklung übernimmt die KI.
- Oberfläche: Svelte 5 mit SvelteKit (nur statische Dateien, eine Seite), Svelte Flow,
  CodeMirror 6, Yjs, Paraglide (Deutsch und Englisch).
- Server: Go, möglichst nur Standardbibliothek. **Kein Node.js im Betrieb**, ein schlankes
  Docker-Image mit einem Programm und einem Datenverzeichnis.
- Später: SQLite (`modernc.org/sqlite`), Git-Repos (`go-git`), Yjs-Server (`reearth/ygo`),
  Argon2 mit höchstens zwei Berechnungen gleichzeitig (sonst über 600 MB Speicher),
  IServ über OpenID Connect.
- Muss ohne Docker laufen: `npm run dev` zum Entwickeln, `npm run program` baut eine einzelne Datei.
- Eine Installation gehört zu einer Schule.
- Anmeldung von außen (IServ, LDAP) gibt es immer nur zusätzlich zu Konten mit Passwort. Eingerichtet wird sie in der App
  von Admins (`routes/users/signin`), dort ändern sie auch den Namen der Schule. Ein Admin mit Passwort muss immer bleiben (`keepAdmin`), falls IServ ausfällt.
- IServ (`signin.go`): OpenID Connect nur mit Standardbibliothek. Beim ersten Anmelden entsteht ein Konto ohne Passwort, die Rolle
  zählt nur dabei. Wiedererkannt wird man an der UUID oder an `sub` (`identities`), nie am Benutzernamen: Gibt es schon ein Konto
  mit dem Namen, muss man dessen Passwort eingeben (`routes/connect`) oder ein neues beginnen.
  Name und Benutzername werden bei jeder Anmeldung aus IServ übernommen, der Benutzername nur, wenn er hier frei ist.
- LDAP (`ldap.go`, Bibliothek `go-ldap`): Anmeldung im normalen Formular. Zuerst zählt das Passwort von Brownie, dann fragt
  `checkAnywhere` das Verzeichnis. Konten, Rolle beim ersten Mal, Namen und `routes/connect` wie bei IServ. Active Directory wird
  selbst erkannt, alle anderen wie OpenLDAP gefragt. Wiedererkannt wird man an `objectGUID`, `entryUUID` oder Ähnlichem.
  Zertifikate der Schule trägt der Admin ein (`VerifyConnection`), abschalten lässt sich die Prüfung nicht.
- Ist IServ eingerichtet, steht sein Knopf auf der Anmeldeseite zuerst, darunter nach „oder“ das Formular.
- Aufgaben haben „Bearbeitungszeit bis“, keine Abgabe. Danach dürfen Lehrkräfte des Kurses
  jedes Projekt öffnen und bearbeiten, vorher nur auf Einladung oder Anfrage.
  Ohne Ende (`due` NULL, 0 in `copy_due`) dürfen sie das von Anfang an.
- Neue Aufgaben entstehen auf zwei Wegen: aus einem privaten Projekt (als Kopie, das muss immer möglich bleiben) oder direkt im Kurs mit
  „Neue Aufgabe“: leer, vom Computer (auch durch Hineinziehen) oder aus den eigenen Projekten. Direkt im Kurs gibt es kein privates Projekt
  dazu (`POST /api/projects` mit `course`, `origin_id` NULL), aufheben lässt sie sich mit
  „In meine Projekte kopieren“ (`ui/KeepDialog.svelte`), danach ist diese Kopie ihr `origin_id`. Beim Löschen rät nur dann etwas dazu, wenn es
  kein privates Projekt gibt (`ui/DeleteTaskDialog.svelte`). Nach dem Stellen landet man immer in der
  Übersicht des Kurses, wo der Entwurf zu sehen ist, nicht auf der Seite der Aufgabe (vom Projektinhaber so entschieden).
  Wo man keine Dateien ablegen kann, sagt `ui/NoDrop.svelte`, wohin damit.
- Öffnet eine Lehrkraft ein privates Projekt, von dem es Aufgaben gibt, sagt das kurz ein Hinweis unten mit Links dorthin (`ui/TaskNotice.svelte`,
  `tasks` in `projectInfo`).
- „Selbst beginnen“ und „Selbst weiterarbeiten“ bleiben in der Aufgabenliste, wo sie sind und wie sie heißen (vom Projektinhaber so entschieden).
- Schüler sehen in der IDE neben dem Projektnamen, bis wann die Bearbeitungszeit geht. Ein Klick erklärt, dass man nichts abgeben muss.
- Klicken Schüler auf die Zeile einer Aufgabe, sehen sie vor dem Beginnen zuerst Text und PDFs (`ui/BeginDialog.svelte`), danach öffnet sie das Projekt.
- Im Klassendiagramm bleibt es bei Rechtsklick und langem Drücken, ohne „…“ an den Klassen (vom Projektinhaber so entschieden). Hinweise
  dazu richten sich nach dem Gerät (`touch.ts`).
- Private Projekte sieht die Lehrkraft nur, wenn sie eingeladen wird.
- Jedes Projekt einer Lehrkraft kann Aufgabe werden: Es hat eine Aufgabenstellung und auf Wunsch
  eine Lösung. Die Lösung ist ein eigenes Projekt, das nirgends einzeln aufgeführt wird und nur
  über das Projekt erreichbar ist. Auch ein vorhandenes Projekt kann zur Lösung werden.
- Eine Aufgabe gehört genau einem Kurs. Aus einem privaten Projekt entsteht sie immer als Kopie (Vorlage, Lösung, Aufgabenstellung,
  `copyTask` in `tasks.go`), auch beim ersten Kurs. Das private Projekt bleibt privat: Andere Lehrkräfte kommen nie hinein, und Änderungen gelten
  nur für eines von beiden. Die Vorlage (`kind` `template`) steht nur im Kurs, `tasks.origin_id` sagt, woher sie kommt.
- Wird ein Kurs gelöscht, werden alle seine Aufgaben gelöscht. Was Schüler geschrieben haben, behalten sie.
- „Aufgabe löschen“ geht immer, auch wenn sie geändert oder begonnen wurde. Eine Zuweisung, die man nur aufhebt, gibt es nicht. Was Schüler geschrieben haben, behalten sie.
- Wird eine Lehrkraft gelöscht (`leaveCourses` in `accounts.go`), gehen ihre Aufgaben ohne Rückfrage an eine andere Lehrkraft des Kurses.
  Nur für Kurse ohne eine andere wählt man, wer den Kurs bekommt, oder löscht ihn. Bei einer neuen Rolle verhindern solche Kurse die Änderung.
- Die Aufgabenstellung ist Markdown (`ui/markdown.ts`): kein HTML, keine Bilder, Links nur zu Webseiten und Mail. Dazu kommen PDFs
  (`files.go`, `ui/TaskFiles.svelte`), höchstens 20 zu je 20 MB. Schüler sehen sie unter dem Text oder allein, wenn es keinen gibt.
  Text und PDFs gelten sofort, ohne neues Veröffentlichen.
- PDFs und Markdown-Dateien werden bei Lehrkräften nie Dateien des Projekts, sondern Aufgabenstellung (`takeTaskParts` in `project/import.ts`).
  Ausnahme: Hat ein ganzes Projekt mehrere Markdown-Dateien, bleiben sie darin. Bei Schülern und ohne Konto bleibt beides eine Datei.
- Schüler können in einem Kurs eigene Projekte beginnen (`course_projects`) und wählen selbst den Ordner des Kurses. Es bleiben private
  Projekte: Lehrkräfte sehen sie nicht, nicht einmal in der Liste, außer auf Einladung. Ohne den Kurs stehen sie unter „Meine Projekte“.
- Nach dem Ende der Bearbeitungszeit können Schüler zu dieser Aufgabe keine Lehrkraft mehr einladen, weil die des Kurses dann ohnehin hineinkommen
  (`candidates` in `shares.go`). In Softwareprojekten laden sie weiter andere Schüler ein.
- Zugriffsanfragen gelten immer 90 Minuten (`requested` in `shares.go`, steht auch auf den Knöpfen).
- Bei Schülern heißt die Übersicht in der Kopfzeile „Kurse“, bei Lehrkräften „Aufgaben“.
- Aufgaben sieht man pro Kurs, mit Ordnern des Kurses, die nur Lehrkräfte ändern. Der zuletzt
  gewählte Kurs steht im Konto (`chooseCourse`), nie in der Adresse. Die Lösung wird für jeden Kurs von Hand freigeschaltet.
- Der zuletzt angesehene Ordner steht im Konto, einer für die Projekte (`users.folder`) und einer für den zuletzt gewählten Kurs
  (`users.task_folder`). Gibt es ihn nicht mehr, sieht man wieder alles.
- Sprache, Darstellung (hell, dunkel, Gerät) und Blockfarben im Quelltext (`ui/scopes.ts`) stehen im Menü hinter dem Namen
  (`ui/SettingsButton.svelte`) und im Konto. NULL heißt: nie gewählt, dann gilt der Browser.
- Projekte und Aufgaben zeigt man als Zeilen (Vorgabe) oder Karten, sortiert nach letzter Änderung (Vorgabe bei Projekten),
  Erstelldatum (Vorgabe bei Aufgaben) oder Name (`ui/ListOptions.svelte`). Die Ansicht gilt für beide gemeinsam, die Sortierung
  einzeln. Beides steht im Konto. Laufende und zuletzt geöffnete
  Aufgaben behalten ihre eigene Reihenfolge.
- Git-Stände entstehen automatisch nach einer Pause, beim Übersetzen, mit Strg+S und beim Benennen
  (`git.go`, Art steht im Commit). Der aktuelle Stand liegt in der Datenbank.
- Ohne WebSocket gibt es nur eine Meldung (`Connection.blocked`), noch keinen Ersatzweg.
- Dateien, die keine Klassen sind, stehen unter dem Diagramm und sind dort löschbar (`ui/ProjectFiles.svelte`).
- In Java öffnet man Reiter selbst (Diagramm, „Weitere Dateien“) und schließt sie mit dem Kreuz. Anfangs ist nichts offen, außer es gibt genau
  eine Klasse (`tabs` in `workspace.svelte.ts`).
- Die Eingabe in Java ist nur zu sehen, während das Programm darauf wartet (`waiting` in `workspace.svelte.ts`).
- Oben in der IDE steht neben dem Namen, was offen ist (`origin` in `opened.svelte.ts`): privates Projekt, Vorlage, Lösung, eigene Bearbeitung,
  Schülerlösung oder gemeinsame Bearbeitung, bei Aufgaben mit dem Kurs.
- In der IDE zählt jede Zeile Höhe: Höhe der Kopfzeile, Leisten und Abstände stehen als Variablen in `ui/ProjectFrame.svelte`, größer nur bei
  Bedienung mit dem Finger (`pointer: coarse`). Alle Knöpfe
  bleiben sichtbar und stehen oben, nicht über dem Quelltext (beides ausprobiert). Vollbild: `ui/FullScreen.svelte`, Escape beendet es, schließt in Chromium aber zuerst Menüs und Vorschläge.
- Im Quelltext fasst die Schrift keine Zeichen zusammen (`<=`, `==`), dafür sorgt eine Regel in `app.css`.
- Parameter beim Aufruf müssen gültiges Java sein (`parseArgument`), nur byte und short ohne Cast.
- Kurscodes gelten 90 Minuten (`codeMinutes`), danach sieht sie niemand mehr. Sie haben 4 Zeichen, falsche werden deshalb gezählt (`guesses` in `courses.go`).
- Zu jedem Konto gibt es eine gemeinsame Notiz (`notes`), die alle Lehrkräfte und Admins sehen und ändern. Hat sie inzwischen jemand
  anderes geändert, lehnt der Server ab (`note-changed`).
- Lehrkräfte dürfen Schüler zu Lehrkräften machen und Konten für Lehrkräfte anlegen. Zurücknehmen und Adminrechte vergeben können nur Admins.
- Schüler können eine begonnene Aufgabe neu beginnen (Menü der Aufgabe, `restartCopy` in `tasks.go`): dasselbe Projekt, wieder mit der
  Vorlage, der alte Stand bleibt im Verlauf. Nach dem Ende bleibt der Stand vom Ende für die Lehrkraft gültig. In Softwareprojekten geht das nicht.
- Ohne Aufgabenstellung sehen Schüler in der IDE den Reiter „Aufgabe“ nicht, außer die Vorlage wurde in einer Datei geändert, die sie auch geändert haben.
- Jede Lehrkraft und jeder Admin darf jeden Kurs ändern. Aufgaben, Ergebnisse und Projekte bleiben bei den Lehrkräften des Kurses.
- Vorgegebene Passwörter muss man beim ersten Anmelden ändern (`temporary`). Passwortfelder immer mit `ui/PasswordField.svelte`.
- Updates: neues Image ziehen und starten genügt, auch über mehrere Versionen hinweg. Eine neue Fassung
  muss deshalb alle Daten älterer lesen können. Vor jeder Änderung der Datenbank legt der Server eine
  Kopie in `backups` an (`backUp` in `db.go`).
- Das Docker-Image entsteht nur aus einem Git-Tag wie `v1.2.0` (`ci.yml`), nicht bei jedem Push.
- Die Version steht unten rechts auf allen Seiten mit Kopfzeile (`ui/Header.svelte`), nicht in der IDE. Sie kommt beim Bauen aus dem Git-Tag
  (`__VERSION__` in `vite.config.ts`), für Docker aus `BROWNIE_VERSION`. `v0.10+3` heißt: drei Commits nach v0.10.
- Ob Änderungen einer Aufgabe zu veröffentlichen sind, sagt der Vergleich des Inhalts (`changesSince`).
- Die Ausgabe zeigt von Hand Aufgerufenes als gültiges Java (`writeArgument` in `java/values.ts`).
- Lehrkräfte können eine veröffentlichte Aufgabe wie Schüler bearbeiten („Selbst beginnen“): eine eigene Kopie in `copies`, die
  in keiner Auswertung steht, weil diese über `course_members` gehen. Die Lösung zeigt sie erst nach der Freigabe.
- Eine freigeschaltete Lösung öffnen Schüler als eigenes Projekt in der IDE (`routes/tasks/[id]/solution`): ausprobieren ja, ändern
  nein (`fixed`, `mayChange`), ohne Verbindung zum Server. Den Vergleich mit dem eigenen Code gibt es dort als Knopf.
- Konten anlegen: Das erste Feld einer Zeile ist immer der ganze Name, das zweite der Benutzername. Nichts wird umgestellt.
- Im Kurs stehen laufende Aufgaben (veröffentlicht, Ende in der Zukunft) immer oben, auch in Ordnern. Unter „Alle Aufgaben“
  folgen die drei zuletzt geöffneten (Tabelle `opened`, `noteOpened` in `tasks.go`).
- Wer aus einem Kurs entfernt wird, behält begonnene Aufgaben unter „Meine Projekte“. Davor erscheint eine Warnung, die das erklärt.
  Kurse ändert man auch unter „Konten“, einzeln (+) oder für mehrere (`ui/CoursesDialog.svelte`).
- Eine Aufgabe ist zuerst ein Entwurf (`task_courses.published`) und lässt sich wieder dazu machen. Beim Stellen wählt man nur den
  Kurs, die Bearbeitungszeit erst beim Veröffentlichen (`ui/TaskFlow.svelte`).
- Eingabefelder außerhalb der Anmeldung bekommen `{...noFill}` (`ui/noFill.ts`), damit Passwortmanager sie in Ruhe lassen. Wo „Benutzername“ in der Nähe steht, zusätzlich `type="search"`.
- Auswahl aus langen Listen (Projekte, Personen, Ordner, Kurse) in Dialogen über `ui/Combobox.svelte`.
- Tests laufen nur im Browser, verschleiert. Testklassen erstellen und sehen nur Lehrkräfte.
  Schüler sehen Testname, bestanden oder nicht, und den Hinweis der Lehrkraft.
- Ordner: links Baum, in der Mitte alle Projekte des Ordners samt Unterordnern.
- Beliebige JARs mit reinem Java. JUnit in der neuesten Version.
- iPads erwünscht.
- Python läuft mit Pyodide im Browser, der Code dafür liegt in diesem Repo (kein eigenes für die Laufzeit). Ein Projekt ist entweder
  in Java oder in Python (`project.language`), gewählt beim Anlegen, erkannt beim Importieren. Python hat eine eigene Oberfläche
  (Dateibaum, Code, Konsole mit `>>>`, Grafik), grün statt blau. In allen Listen steht die Sprache dabei (`ui/LanguageLabel.svelte`).
- Alle Pakete von Pyodide gehen und werden geladen, sobald ein Programm sie importiert (jedes einmal in Chromium importiert). Andere
  in reinem Python kommen nur auf Wunsch von PyPI: `requirements.txt` im Projekt oder `micropip`, sonst lüde ein Tippfehler Fremdes.
  Ausgeliefert werden nur Python selbst und die häufigsten (`static/python`). Den Rest holt der Server bei Bedarf und prüft ihn
  (`packages.go`), auf GitHub Pages der Browser direkt von jsDelivr. Schüler erreichen so nur den eigenen Server, außer bei PyPI.
- Ordner in Python-Projekten: verschieben durch Ziehen im Dateibaum (`ui/FileTree.svelte`) oder im Menü. Leere Ordner stehen in der Yjs-Map
  `directories`, Programme sehen sie auch. Beim Umbenennen und Verschieben bleiben `import`-Zeilen, wie sie sind.
- Ein Python-Programm darf Dateien schreiben: Neue und geänderte kommen danach ins Projekt, vorhandener Quelltext wird nie überschrieben.

## Aufbau

- `web/src/lib/project`: ZIP, BlueJ-Format, Projekt als Yjs-Dokument, Speicher (IndexedDB)
- `web/src/lib/java`: Quelltext grob auswerten (Diagramm), Werte und Argumente
- `web/src/lib/runtime`: Typen und Laden der Laufzeit
- `web/src/lib/workspace.svelte.ts`: Zustand eines geöffneten Projekts, spricht mit der JVM
- `web/src/lib/python`: alles zu Python. `runtime.ts` ist die Schnittstelle der Seite, `worker.ts` der Worker mit Pyodide, `py/` der
  Teil in Python (`brownie_run` startet und räumt auf, `_recorder` zeichnet für den Debugger auf, `_io`, `_loop`, `_windows`, `_plots`, `_tk`),
  `screen.ts` die nachgebaute Webseite, die SDL (pygame) erwartet, `helper.ts` ein zweiter Worker mit Vorschlägen (jedi), Prüfen und
  Formatieren, `workspace.svelte.ts` der Zustand eines Projekts in Python
- `ui/OpenProject.svelte` wählt `Workspace` (Java) oder `PythonWorkspace`. Was beide gemeinsam haben, steht in `ui/ProjectFrame.svelte`
  und `opened.svelte.ts`
- `web/src/lib/ui`: Komponenten. Texte nur über `web/messages/{de,en}.json`
- `web/src/lib/account`: Anfragen an den Server, Konto, Verbindung zu einem offenen Projekt
- `server`: `accounts.go` Konten, `projects.go` Projekte und Rechte (nur `accessTo` entscheidet),
  `signin.go` Anmeldung mit IServ und Konten von außen, `ldap.go` Schulverzeichnis, `courses.go` Kurse, `tasks.go` Aufgaben und Kopien, `tests.go` Testläufe und Ergebnisse,
  `files.go` PDFs der Aufgabenstellung (im Datenverzeichnis unter `files`, nach Hash, Unbenutztes löscht der Server stündlich),
  `shares.go` Freigaben und Anfragen, `live.go` meldet offenen Browsern Änderungen,
  `rooms.go` gemeinsames Bearbeiten (Yjs), `git.go` Verlauf, `db.go` Tabellen (`migrations` nur
  ergänzen, nie ändern). `main.go` und `site.go` liefern die App aus (Header für Threads, Zwischenspeicher, gzip)

- `web/src/lib/tests.ts`: JUnit in der JVM des Projekts, `account/teaching.ts`: Veröffentlichen
  und Nachprüfen in einer eigenen JVM. `web/junit`: Quelltext von `static/junit/brownie-tests.jar`

## Zu beachten

- Jedes private Projekt einer Lehrkraft hat eine Zeile in `tasks` (`missingTasks` in `db.go`), genauso jede Aufgabe eines Kurses.
  `template_id` ist das Projekt selbst, sein Name der Titel. `inUse` sagt, ob ein Kurs oder Schüler damit zu tun haben.
- Testklassen gehören in die Lösung, ohne Lösung ins Projekt. Aus der Vorlage lässt der Server sie
  beim Veröffentlichen weg. Schüler bekommen sie nur
  übersetzt und verschlüsselt (`tests.go`), Ergebnisse gelten für einen Stand des Quelltexts (Hash).

- Auf GitHub Pages gibt es keinen Server: `__ACCOUNTS__` in `vite.config.ts` schaltet Konten dort ab.
- Nach jeder Änderung an Rechten `rooms.recheck()` aufrufen, sonst bleiben offene Verbindungen bestehen.
- Java braucht COOP/COEP-Header. Wo sie fehlen (GitHub Pages), ergänzt sie `static/sw.js`.
- `jdk.bundle.gz` darf nicht mit `Content-Encoding: gzip` ausgeliefert werden.
- Die Laufzeit kommt von der Pages-Seite von browser-jvm und ist über Prüfsummen festgelegt.
  Nach jeder neuen Fassung dort: `node scripts/runtime.mjs --update`, sonst scheitert der Bau.
- `web/jvm` ersetzt zwei Klassen der Laufzeit (`runtime/input.ts`, mit `build.sh` und JDK 21 oder neuer nach `static/jvm` gebaut, danach `?v=`
  erhöhen): `UserInput` sagt, dass ein Programm auf eine Eingabe wartet, `Recorder` beginnt erst an roten Punkten und kann das Programm
  anhalten. Befehle der Seite an ihn kommen als Eingabe mit einem Nullzeichen am Anfang (`runtime/debugging.ts`). Ändern sich die Klassen
  in browser-jvm, müssen diese hier mit.
- Der Debugger (`debugger.svelte.ts`, `ui/DebugPanel.svelte`) sieht sich einen aufgezeichneten Lauf an. Im Menü des
  Käfer-Knopfs wählt man: `main` einmal debuggen, oder ab jetzt alle eigenen Aufrufe (`debugCalls`). Übersetzen beendet beides immer. Ein- und
  Ausschalten der Aufzeichnung (`#record` in `workspace.svelte.ts`) lädt die Klassen neu und verwirft alle Objekte. Abgeschaltet wird
  deshalb erst bei einem normalen Aufruf ohne Objekte in der Leiste. Klicks in Fenstern werden nicht aufgezeichnet.
- Rote Punkte (`breakpoints.svelte.ts`, Klick links neben die Zeile oder auf ihre Nummer, F9) gelten für das geöffnete Projekt, werden nicht
  gespeichert und wandern mit dem Text mit. Der Debugger beginnt am ersten, den das Programm erreicht, ohne Punkte am Anfang. An Zeilen ohne Code rücken
  sie beim Start zur nächsten mit Code. Im Menü des Käfer-Knopfs wählt man den Ablauf: „Erst aufzeichnen“ (Vorgabe) oder „Live anhalten“
  (`debugLive`, merkt sich der Browser). Live wartet das Programm an jedem Punkt, ohne Punkte an der ersten Zeile, und alles wird
  trotzdem aufgezeichnet, man kann also zurück. Sind 10.000 Schritte voll, fallen dann die alten weg, statt dass die Aufzeichnung endet.
  Schließt man den Debugger, läuft das Programm weiter.
- Python läuft im Worker ohne Pausen: `input`, `sleep` und Fenster warten mit `Atomics.wait` (`shared.ts`). „Stopp“ löst einen
  `KeyboardInterrupt` aus; reagiert das Programm nicht in 1,5 s, wird Python neu gestartet und die Variablen sind weg.
- Der Stack ist in Chromium knapp, `_protect` in `brownie_run.py` macht deshalb früh einen `RecursionError`. Nur beim Übersetzen von
  Bibliotheken ist mehr erlaubt (`_compile_module`), sonst scheitern solche, die sich tief gegenseitig importieren (`xlrd`, `yt`).
- `tkinter` und `turtle` sind unverändert die von Python, darunter läuft das echte Tcl/Tk 8.6. Pyodide hat beides nicht, `web/tk/build.sh`
  baut daraus `web/tk/tkinter.zip` (im Repo, `npm run python` kopiert es). Selbst geschrieben ist, was Tk von einem X-Server braucht: Fenster,
  Ereignisse und Fensterverwaltung (`x11.c`), Zeichnen (`draw.c`), Schriften des Browsers (`font.c`, `lib/python/fonts.ts`) und der Anschluss an
  Python (`module.c`, `py/brownie_tkinter.py`). Immer wenn Tk wartet, fragt es dort nach: So kommen Eingaben an, und „Stopp“ wirkt.
  Nach einer neuen Fassung von Pyodide die Versionen oben in `build.sh` anpassen und neu bauen.
- SDL erwartet ein `window`. Das gibt es nur, während `screen.ts` ein Ereignis meldet, weil Bibliotheken sonst glauben, auf einer Webseite zu sein.
- Neue Fassung von Pyodide: Adresse und Namen in `python.lock.json` ändern, dann `node scripts/python.mjs --update`. Ohne Zugang zu jsDelivr
  geht beides mit einem Verzeichnis: `BROWNIE_PYTHON` für den Bau, `BROWNIE_PACKAGES` (oder `-packages`) für den Server.
- In Python debuggt man nur Programme, nicht die Eingaben in der Konsole (vom Projektinhaber so entschieden).
- In Python zeichnet der Debugger auch auf, was ein Fenster von pygame, tkinter oder turtle bei jedem Schritt zeigt, und nur den Ordner der
  gestarteten Datei, außer man wählt auch die anderen. Anders als in Java gehören Klicks dazu. Von Objekten eigener Klassen, die eine aus einer
  Bibliothek erweitern (etwa `tk.Frame`), erscheinen nur die Attribute, die das Projekt selbst setzt.
- Nach einem Python-Programm geht es in der Konsole weiter wie in Thonny: Funktionen von `atexit` laufen nur, wenn das Programm Python selbst
  beendet (`exit()`), sonst bliebe etwa Jellys Welt in `mainloop()` hängen. Fenster von `tkinter` und `turtle` leben weiter, während die Konsole
  wartet (`between` in `worker.ts`), dann ohne „Programm beendet“. Nach „Stopp“, `exit()` oder beim Debuggen stehen sie still.
- Fehler im Quelltext von Python stehen in der Sprache der Oberfläche und mit Tipps unter der Zeile (`python/mistakes.ts`), der Typ dahinter, etwa
  `(NameError)`. Die Konsole behält Pythons Worte. Was das Programm selbst mit `raise` meldet, bleibt unverändert, Unbekanntes auch.
- In der Python-Konsole beginnt jeder Start mit einer Linie samt Dateiname und Uhrzeit (`started` in `output.svelte.ts`), alles darüber wird blass,
  auch alte Fehler. Gelöscht wird nichts, damit man Läufe vergleichen kann (vom Projektinhaber so entschieden).
- Python-Projekte aus dem Unterricht, die laufen müssen, liegen in `test-worlds` (nicht im Repo). Jellys Welt (Klasse 8) ist durchprobiert.
- Beim Schließen eines Menüs oder Dialogs sind seine Eigenschaften weg: erst handeln,
  dann `onclose()`.
- Erfolgreiches Übersetzen verwirft alle Objekte.
- Direkt auf `main` pushen, sobald die Tests lokal bestehen (vom Projektinhaber erlaubt).
  Größere Umbauten auf einem Branch.
- `jdk-types.json` entsteht mit `scripts/JdkTypes.java`, bei neuer Java-Version neu erzeugen.
- Schülerprojekte aus dem Unterricht nicht ins Repo legen.
- Kein Pull Request ohne Auftrag. Nur als erledigt melden, was tatsächlich ausgeführt wurde.

## Stand

- [x] Etappe 1: IDE ohne Anmeldung. Tests in Chromium und Firefox bestanden, vom
  Projektinhaber geprüft („funktioniert soweit“).
- [ ] Vorschläge beim Tippen, mit Parametern, Javadoc der eigenen Klassen und Importen.
  `javac` in der Laufzeit findet sie (`complete`, `parameters`), `java/completion.ts` ergänzt
  Schlüsselwörter und JDK-Klassen und sortiert, `ui/help.ts` zeigt sie an. In einer Klasse kommen Methoden von Oberklassen und
  Interfaces dazu, abstrakte zuerst (`java/override.ts`), mit `@Override`, Kopf und Importen. Mit der veröffentlichten
  Laufzeit in Chromium getestet, vom Projektinhaber noch nicht geprüft.
- [ ] Formatieren mit Strg+Umschalt+I (`java/format.ts`, arbeitet auf Tokens und ändert nur
  Leerraum), Übersetzen mit Strg+K, Klassenmenü per Rechtsklick (Tablet: lange drücken). Tests
  bestanden, vom Projektinhaber noch nicht geprüft.
- [ ] Bedienung der IDE: Größen ziehen, „Inspizieren“ als offenes Fenster (`ui/Inspector.svelte`),
  Projekte hineinziehen (`Project.merge`), Vererbungspfeil (`java/inherit.ts`), neue Klassen an
  freier Stelle im Sichtbereich (`project/place.ts`). Tests bestanden, vom Projektinhaber noch
  nicht geprüft.
- [x] Debugger: Käfer-Knopf neben „Ausführen“, danach vor und zurück durch den Lauf, mit Zeile, aktiven Methoden, Variablen,
  Objekten und statischen Feldern. Höchstens 10.000 Schritte. Vom Projektinhaber geprüft („funktioniert super“).
- [ ] Debugger für eigene Aufrufe (Objekte erzeugen, Methoden aufrufen). Tests bestanden, vom Projektinhaber noch nicht geprüft.
- [ ] Rote Punkte und Live-Debuggen in Java und Python. Tests bestanden (Chromium und Firefox), vom Projektinhaber noch nicht geprüft.
- [ ] Fehler schon beim Tippen anzeigen
- [ ] Etappe 4: Anmeldung, Konten verwalten, Projekte auf dem Server, Ordner, Verlauf mit
  Vergleich und Wiederherstellen. Tests bestanden (Go und Browser), vom Projektinhaber noch
  nicht geprüft.
- [ ] Etappe 5: Kurse, Aufgaben, Tests und Nachprüfen. Tests bestanden (Go und Browser), vom
  Projektinhaber noch nicht geprüft.
- [ ] Projekte und Aufgaben zusammengelegt (Lösung am Projekt, Aufgaben pro Kurs mit Ordnern,
  `ui/CourseTasks.svelte`, `ui/TeachPanel.svelte`). Tests bestanden (Go und Browser), vom
  Projektinhaber noch nicht geprüft.
- [ ] PDFs und Markdown-Dateien als Aufgabenstellung, eigene Projekte von Schülern in einem Kurs. Tests bestanden (Go und Browser),
  vom Projektinhaber noch nicht geprüft.
- [ ] „Neue Aufgabe“ direkt im Kurs, auch durch Hochladen und Hineinziehen, und zurück in die eigenen Projekte. Tests bestanden (Go und Browser), vom Projektinhaber noch
  nicht geprüft.
- [ ] Bedienung aus Sicht von Lehrkräften und Schülern durchgesehen (Hinweise, Bearbeitungszeit in der IDE, Knöpfe ohne Kurs). Tests bestanden
  (Go und Browser), vom Projektinhaber noch nicht geprüft.
- [ ] Etappe 6: Einladen, Anfragen, gemeinsames Bearbeiten mit fremden Schreibmarken. Tests
  bestanden (Go und Browser), vom Projektinhaber noch nicht geprüft. Einladen lassen sich nur
  Lehrkräfte, außer in Softwareprojekten (Art einer Aufgabe, `tasks.team`): Dort laden sich auch
  Schüler desselben Kurses gegenseitig ein (vom Projektinhaber so entschieden).
- [x] Anmeldung mit IServ. Tests gegen einen nachgebauten IServ bestanden (Go und Browser), vom Projektinhaber
  mit einem echten ausprobiert („klappt super“).
- [ ] Anmeldung mit LDAP. Tests gegen ein nachgebautes Verzeichnis bestanden (Go und Browser), dazu von Hand gegen OpenLDAP
  und Samba als Active Directory. Mit einem Verzeichnis einer Schule noch nicht ausprobiert, vom Projektinhaber noch nicht geprüft.
- [ ] Python: Projekte, Konsole, Pakete, pygame, Diagramme, Vorschläge, Formatieren und Debugger. Tests bestanden (Chromium und Firefox),
  dazu von Hand das pygame-Projekt des Projektinhabers und rund 80 kleine Programme mit den üblichen Paketen. Vom Projektinhaber noch
  nicht geprüft, auf iPads nicht ausprobiert.
  - `tkinter` und `turtle` (echtes Tk): Pythons eigene Tests dazu bestehen in Chromium und Firefox (1.127 zu `tkinter`), die von Tk bis auf solche,
    die mehrere Programme, Farbpaletten oder bestimmte Schriften brauchen. Alle Programme aus dem Unterrichtsmaterial für Baden-Württemberg
    (Klasse 8, 9 und 11) laufen in beiden. Vom Projektinhaber noch nicht geprüft.
  - Auf Touch-Geräten hat das Fenster einen Knopf für die Bildschirmtastatur. Auf echten Tablets nicht ausprobiert.
  - Grenze: Die Zwischenablage von `tkinter` ist nur seine eigene, nicht die des Geräts.
  - Geht mit Pyodide nicht: Threads und weitere Prozesse, `socket`, Netzwerk nur zu Seiten, die es erlauben (CORS),
    Pakete mit nativem Code, die Pyodide nicht hat. In pygame fehlen `freetype`, `scrap` und Gamepads.
  - Tests zu Aufgaben gibt es nur in Java. Aufgaben in Python lassen sich ohne Tests stellen.
