# Revistide

Revistide ist eine Lernanwendung für die persönliche Nutzung auf dem Smartphone oder Computer. Sie hat ein React-Frontend, ein Rust-Backend und eine SQLite-Datenbank. Die deutsche Oberfläche bietet eigene Multiple-Choice-Fragenlisten und ein Länderquiz auf einer interaktiven Weltkarte.

## Lokal starten

Du brauchst aktuelles stabiles Rust, Node.js 24+ und npm. Starte das Backend im Projektverzeichnis:

```sh
cargo run -p revistide-server
```

Öffne ein zweites Terminal und starte das Frontend:

```sh
cd frontend
npm ci
npm run dev
```

Wenn du `npm ci` in `frontend/` ausgeführt hast, kannst du beide Prozesse auch mit `./dev.sh` starten.

Öffne `http://localhost:5173`. Vite leitet `/api` an `127.0.0.1:3001` weiter. Beim ersten Start erstellt das Backend die Datenbank unter `data/revistide.sqlite`. Es führt die Migrationen aus und legt 198 Länder an. Lass für den lokalen Betrieb die Backend-Adresse und den Token in den Einstellungen leer.

## Lernen und Quiz

- **Lernen:** Lies eigene Listen mit Frage, Antwort und optionalem Wikipedia-Link. Du kannst auch Länder auf der Karte antippen.
- **Quiz:** Wähle 1 bis 100 Fragen pro Runde (Standard 10). Unter „Alle Themen“ mischt die Anwendung Welt, Kartenpakete und alle quizbereiten eigenen Listen. Jedes verfügbare Thema kommt mindestens einmal vor. Bei Bedarf steigt die Mindestzahl auf die Anzahl der Themen, auch über 100 hinaus. Reichen die unterschiedlichen Fragen nicht aus, endet die Runde früher. Die Einstellung für das gemischte Weltquiz gilt nur innerhalb von „Welt“. Die Anwendung wählt Antwortoptionen aus anderen Antworten derselben Liste. Für Multiple Choice braucht die Liste mindestens zwei unterschiedliche Antworten.
- **Wiederholen:** Ein Fehler startet eine Korrektur. Nach zwei richtigen Antworten hintereinander folgen Wiederholungen nach **1, 3, 7, 14, 30, 30 und 30 Tagen**. Nach sieben erfolgreichen fälligen Wiederholungen endet die Folge. Ein neuer Fehler setzt die Korrektur und die Termine zurück. Richtige Antworten vor dem Termin verändern ihn nicht. Fällige Antworten im normalen Quiz zählen mit. Fragen ohne vorherigen Fehler kommen nicht in die Wiederholung.
- **Fortschritt:** Die Übersicht zeigt die Antwortstatistik, offene Fehler, Wiederholungstermine und die Abdeckung. Die Abdeckung zählt Inhalte, die du ausprobiert hast. Sie zeigt nicht, welche Inhalte du beherrschst. Frühere Versuche bleiben erhalten, wenn du Inhalte änderst oder Listen löschst.
- **Meine Listen:** Bearbeite Inhalte, importiere oder exportiere JSON-Dateien oder füge mit KI erstelltes JSON ein. Wenn du eine Frage oder Antwort änderst, beginnt der Lernstand dieses Eintrags neu. Inhaltsänderungen beenden offene Runden mit dieser Liste.

Nur die erste Antwort zählt. Der Server speichert jede Antwort sofort. Gespeicherte Antworten bleiben erhalten, wenn du die Seite neu lädst oder eine Runde abbrichst. Nach dem Neuladen kannst du offene Runden fortsetzen. Bei Verbindungsfehlern bleibt die ausgewählte Antwort erhalten. Du kannst sie erneut speichern.

Eigene Kartenfragen können als JSON importiert werden, siehe [Kartenfragen und Kartenpakete](docs/CONTENT.md#kartenfragen).

## Karte bedienen

Mit dem Mausrad oder zwei Fingern kannst du die Karte zoomen. Ziehe die Karte, um sie zu verschieben. Wenn du die Karte vergrößert hast, kannst du sie auch mit einem Finger verschieben. Ohne Zoom kannst du die Seite mit einem Finger scrollen.

Für die Tastatur gelten diese Tasten:

- Wähle Länder mit Tab und Enter/Leertaste aus.
- Zoome mit +/−.
- Verschiebe die Karte mit den Pfeiltasten.
- Setze die Karte mit Pos1 zurück.

Kleine Länder haben zusätzliche Auswahlpunkte. Wikipedia-Links öffnen neue Tabs. Im Quiz erscheinen diese Links erst nach der Antwort.

Beim Lernen öffnet die Länderauswahl links neben der Karte eine Informationskarte mit Flagge, Hauptstadt, Fläche und Einwohnerzahl samt Bezugsjahr. Auf schmalen Bildschirmen steht sie kompakt unter der Karte. Mit × schließt du die Auswahl. Nach einer Quizantwort kannst du ebenfalls Länderinformationen aufrufen.

## Als App installieren

Die gebaute Version ist eine Progressive Web App. Öffne sie über HTTPS. Lokal kannst du auch localhost verwenden.

Je nach Browser kannst du die App so installieren:

- Wenn dein Browser die Installation anbietet, klicke oben auf **App installieren**.
- Wähle im Browsermenü **App installieren** oder **Zum Startbildschirm**.
- Auf iPhone und iPad findest du **Zum Startbildschirm** im Teilen-Menü von Safari.

Nach dem ersten vollständigen Download ist die App-Oberfläche offline verfügbar. Zum Lernen und für Quiz, Wiederholungen und Fortschritt brauchst du eine Verbindung zum persönlichen Backend. Die App merkt offline keine Antworten für den späteren Versand vor. Der Browser speichert deine Verbindungseinstellungen und dein Farbschema.

Die App lädt neue Versionen im Hintergrund. Sobald du alle App-Fenster und Tabs schließt, aktiviert der Browser die neue Version. Ein Update lädt eine laufende Runde nicht neu. Der Vite-Entwicklungsserver registriert keinen Service Worker.

## Konfiguration

| Variable                    | Standard                                      | Bedeutung                                                   |
| --------------------------- | --------------------------------------------- | ----------------------------------------------------------- |
| `REVISTIDE_LISTEN`          | `127.0.0.1:3001`                              | IP und Port des Rust-Servers                                |
| `DATABASE_URL`              | `sqlite://data/revistide.sqlite`              | SQLite-Datenbank                                            |
| `REVISTIDE_API_TOKEN`       | leer                                          | Persönlicher Bearer-Token. Außerhalb Loopback erforderlich. |
| `REVISTIDE_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Erlaubte Browser-Origins, durch Kommas getrennt             |
| `RUST_LOG`                  | `revistide_server=info,tower_http=info`       | Logfilter                                                   |
| `VITE_BASE_PATH`            | `/`                                           | Frontend-Assetpfad beim Build                               |

Das Projekt folgt für GitHub Pages und VPS dem Modell von ChessLense. Bei diesem Aufbau liegt das statische Frontend auf GitHub Pages. Das Backend läuft unter systemd hinter HTTPS. Den persönlichen API-Token trägst du in den Browser-Einstellungen ein. Siehe [Deployment und Backup](docs/DEPLOYMENT.md).

## Entwicklung und Prüfung

```sh
cargo fmt --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
npm run lint --prefix frontend
npm test --prefix frontend
npm run build --prefix frontend
npm run test:pwa --prefix frontend
npm run test:pwa:browser --prefix frontend
```

Die Backend-Logik steht in `server/src/tasks.rs` und `review.rs`. `server/src/api.rs` verwaltet HTTP-Anfragen, Transaktionen und Runden. Neue React-Interaktionen ergänzt du über die Task-Registry.

Weitere Informationen: [Inhaltsformat und Erweiterungen](docs/CONTENT.md), [HTTP API](docs/API.md), [JSON-Beispiel](examples/collection.json).

Der Server speichert Lerninhalte, Wiederholungen und Runden zentral. Der Browser speichert die Verbindungseinstellungen und darf versionierte Kartenassets zwischenspeichern. Die installierbare App kann ihre Oberfläche offline öffnen. Für Lerninhalte, Quizantworten und Fortschritt brauchst du weiterhin das Backend.

Diese Version unterstützt keine Benutzerkonten. Sie führt keine KI-Aufrufe aus und übernimmt keine bisherigen WorldQuiz-Browserfortschritte.

## Quellen und Lizenz

Anwendungscode: GPL-3.0-or-later, siehe [LICENSE](LICENSE). Länderkarte und Kartenbedienung stammen aus WorldQuiz; Datenbank unter ODbL, Natural-Earth-Karte unter Public Domain. Siehe [Quellen und Änderungen](ATTRIBUTION.md). Kartenassets werden vom Backend ausgeliefert, Flaggen sind im Frontend gebündelt. Die Assets sind lokal gebündelt und benötigen beim Lernen keine externen Kartenanbieter.

## Browserprüfung

`npm run test:e2e --prefix frontend` startet eigene Testserver mit einer temporären SQLite-Datei. Der Test prüft die Desktop- und Mobile-Ansichten in Chromium.

Standardmäßig nutzt der Test ein installiertes `/usr/bin/chromium`. Alternativ kannst du `CHROMIUM_PATH` setzen oder den Playwright-Browser mit `cd frontend && npx playwright install chromium` installieren. Screenshots und Fehler-Traces liegen unter `frontend/test-results/`.


## Weitere Welt-Modi und eigene Orte

Das Weltquiz bietet zusätzlich Hauptstädte, Flaggen, Einwohnerzahlen, Flüsse, Berge, Ozeane und Meere, Seen, berühmte Städte und gemischte Runden. Unter **Meine Listen → Neue Liste → Orte auf der Karte** kannst du eigene geografische Quizlisten mit Namen und Breitengrad/Längengrad erstellen, bearbeiten und als JSON austauschen. Berge und Städte verwenden dieselbe Punktdarstellung wie eigene Sehenswürdigkeiten. Siehe [Ortslisten und Format](docs/CONTENT.md#punktbasierte-ortslisten).


Geografische Listen sind jetzt direkt bearbeitbar: Punkte, Linien und Flächen werden als GeoJSON-Koordinaten gespeichert und für Lernkarte sowie Quiz gemeinsam verwendet. Gebündelte Listen können mit Änderungsvorschau auf ihr Original zurückgesetzt werden; Länder bleiben geschützt. Eigene Listen können an gemischten Quizrunden teilnehmen. [Geografische Sammlungen und Migration](docs/CONTENT.md#editierbare-geografische-sammlungen-version-2).

Unter **Lernen** und **Quiz** kannst du auch **USA**, **Bayern**, **Mecklenburg-Vorpommern**, **Großbritannien** oder **Färöer-Inseln** wählen. Unter **Meine Listen** kannst du weitere [Geografiepakete](docs/CONTENT.md#regionale-geografiepakete) als ZIP-Dateien importieren und exportieren.

Unter **Quiz → Großbritannien → Einwohnerzahl** schätzt du für 30 Städte die Einwohnerzahl im angegebenen Jahr. Unter **Lernen → Großbritannien → Städte** zeigt die Infokarte die veröffentlichte Zahl und das Bezugsjahr. Der **Großbritannien-Mix** enthält weiterhin nur Kartenfragen.
