# GitHub Pages + Linux-VPS

Das Frontend ist statisch. Der Rust-Server und seine SQLite-Datei laufen auf dem VPS. Du brauchst keinen separaten Datenbankdienst.

Rust und Node brauchst du nur zum Bauen. Zur Laufzeit genügt das zum Server passende Binary mit den üblichen Linux-Systembibliotheken. SQLx bindet SQLite ein.

## Frontend veröffentlichen

1. Pushe das Repository zu GitHub.
2. Wähle in **Settings → Pages → Source** GitHub Actions aus.
3. Veröffentliche das Frontend mit `.github/workflows/deploy-github-pages.yml`. Der Workflow setzt den Asset-Basispfad auf das Repository. Für eine eigene Domain setze `VITE_BASE_PATH` im Workflow auf `/`.
4. Trage nach dem Veröffentlichen unter **Einstellungen** die HTTPS-Backend-Adresse ohne `/api` ein.
5. Trage dort den persönlichen Token ein.

Der Browser speichert beide Werte nur lokal. Trage sie nicht in das Frontend-Bundle oder in GitHub-Variablen ein.

## PWA ausliefern

`npm run build --prefix frontend` erzeugt das Frontend in `frontend/dist/`. Das Verzeichnis enthält auch das Manifest, die Icons und einen versionierten Service Worker. Veröffentliche das gesamte Verzeichnis gemeinsam.

Der vorhandene GitHub-Pages-Workflow berücksichtigt den Unterpfad des Repositorys. Für eine eigene Domain verwende `VITE_BASE_PATH=/`.

Die Installation und der Service Worker brauchen HTTPS. Auf localhost ist auch HTTP möglich. Liefere die Dateien so aus:

- Verwende für `sw.js` einen JavaScript-MIME-Typ. Vermeide einen langlebigen HTTP-Cache, zum Beispiel mit `Cache-Control: no-cache`.
- Verwende für `manifest.webmanifest` den MIME-Typ `application/manifest+json`.
- Leite fehlende Assets oder API-Anfragen nicht auf `index.html` um.

Der Service Worker speichert nur die gebündelten statischen Frontend-Dateien in seinem Cache. Er speichert dort keine Backend-Antworten oder Token. Wenn ein Download abbricht, bleibt die bisherige Version erhalten. Updates warten, bis du alle App-Fenster und Tabs schließt.

Wenn du Website-Daten löschst, entfernt der Browser auch den Offline-Cache und die lokal gespeicherten Einstellungen.

`npm run test:pwa:browser --prefix frontend` baut temporäre Versionen für `/` und `/Revistide/`. Der Test prüft den Offline-Start und das Update-Verhalten auf Desktop und Mobilgeräten.

## Backend auf Debian/Ubuntu installieren

Baue das Binary auf dem VPS oder einem kompatiblen Linux-Buildsystem:

```sh
cargo build --release --locked
```

Wenn du auf einem anderen System baust, müssen Architektur und Laufzeitbibliotheken zum VPS passen. Der Treiber baut SQLite mit. Du brauchst keine SQLite-Entwicklungsbibliothek auf dem Host.

Führe die einmalige Installation auf dem VPS als Administrator aus. Passe die Pfade bei Bedarf an:

```sh
sudo useradd --system --home /var/lib/revistide --shell /usr/sbin/nologin revistide
sudo install -d -m 755 /opt/revistide
sudo install -m 755 target/release/revistide-server /opt/revistide/revistide-server
sudo install -m 600 deploy/revistide.env.example /etc/revistide.env
sudo install -m 644 deploy/revistide.service /etc/systemd/system/revistide.service
```

Bearbeite `/etc/revistide.env`:

1. Setze einen zufälligen Token ein. Du kannst ihn z. B. mit `openssl rand -hex 32` erzeugen.
2. Setze den erlaubten Frontend-Origin. Bei GitHub Pages ist er `https://NAME.github.io`, ohne Repository-Pfad.
3. Trenne mehrere Origins mit Kommas. Lass abschließende Slashes weg.
4. Lass den Backend-Port auf `127.0.0.1:3001`.

Führe danach diese Befehle aus:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now revistide
sudo systemctl status revistide
sudo journalctl -u revistide -n 50
```

systemd erstellt `/var/lib/revistide` für die Datenbank. Beim Start führt das Backend die Migrationen aus und legt den Länderkatalog an. Wenn dabei ein Fehler auftritt, startet das Backend nicht.

Verwende die Beispielkonfiguration für Caddy oder integriere die Nginx-Location in einen bestehenden HTTPS-VHost:

- Für Caddy ersetze den Domainnamen. Richte DNS auf den VPS.
- Für Nginx richte die Zertifikate über die vorhandene Zertifikatsverwaltung ein.

Öffentlich brauchst du nur HTTPS und den bestehenden SSH-Zugang.

## Verbindung prüfen

```sh
curl --fail https://revistide-api.example.de/api/health
```

Verbinde danach das Frontend. Lege eine Liste an. Wenn bei geschützten Anfragen der Token fehlt oder falsch ist, muss der Server HTTP 401 liefern.

CORS beschränkt Browserzugriffe und ergänzt den Token. Es ersetzt keine Authentifizierung. Ohne Token darf das Backend nur auf Loopback lauschen.

## Aktualisieren und zurückrollen

1. Erstelle vor jedem Update eine Sicherung.
2. Baue das neue Binary.
3. Stoppe den Dienst.
4. Ersetze das Binary.
5. Starte den Dienst. Die Migrationen laufen automatisch.
6. Prüfe die Logs.
7. Prüfe `/api/health`.
8. Prüfe eine authentifizierte Lernanfrage.

Bei nicht kompatiblen Schemaänderungen musst du für ein Rollback das alte Binary und die passende Datenbanksicherung wiederherstellen. Diese erste Version enthält eine initiale Migration. Sie enthält keine destruktiven Upgrade-Migrationen.

## Konsistente SQLite-Sicherung erstellen

Das Paket `sqlite3` brauchst du nur für die Wartung. Lege als Administrator ein geschütztes Backup-Verzeichnis an. Die Online-Backup-Funktion erzeugt auch im WAL-Modus eine konsistente Sicherung:

```sh
sudo install -d -m 700 /var/backups/revistide
sudo sqlite3 /var/lib/revistide/revistide.sqlite '.backup /var/backups/revistide/revistide.sqlite'
sudo chmod 600 /var/backups/revistide/revistide.sqlite
sudo sqlite3 /var/backups/revistide/revistide.sqlite 'PRAGMA integrity_check;'
```

Bewahre Backups regelmäßig unter unterschiedlichen Dateinamen auf. Sichere sie zusätzlich außerhalb des VPS. Eine Kopie der laufenden Hauptdatei allein reicht im WAL-Modus nicht aus.

## Sicherung wiederherstellen

Die Wiederherstellung überschreibt den aktuellen Lernstand. Erstelle bei Bedarf vorher eine zusätzliche Sicherung.

```sh
sudo systemctl stop revistide
sudo sqlite3 /var/lib/revistide/revistide.sqlite '.restore /var/backups/revistide/revistide.sqlite'
sudo chown revistide:revistide /var/lib/revistide/revistide.sqlite
sudo chmod 600 /var/lib/revistide/revistide.sqlite
sudo systemctl start revistide
```

Der Integrationstest erzeugt und öffnet eine konsistente Sicherung. Er prüft, ob die Sammlung und die Runde erhalten bleiben.

Vollständige Sicherungen enthalten Inhalte, Versuche, Inhaltsversionen, offene Runden und Termine. Listenexporte enthalten nur Inhalte.
