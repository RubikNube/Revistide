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

Für Updates brauchst du auf dem VPS einen laufenden `revistide.service`, einen Benutzer mit `sudo` und einen eigenen Checkout von `main` unter `~/Revistide`. Der Benutzer braucht Lesezugriff auf `origin` und eine native Rust-Toolchain mit C-Compiler und Linker. Installiere bei Bedarf die Pakete `git`, `build-essential`, `curl`, `sqlite3` und `util-linux` auf dem VPS.

Ersetze `mein-vps` durch dein SSH-Ziel und führe den Befehl lokal aus:

```sh
ssh -t mein-vps '
    set -e
    cd "$HOME/Revistide"
    exec 9>"$HOME/.revistide-update.lock"
    flock -n 9 || { echo "Ein Revistide-Update läuft bereits." >&2; exit 1; }
    test "$(git branch --show-current)" = main ||
        { echo "Der Deployment-Checkout muss auf main stehen." >&2; exit 1; }
    changes=$(git status --porcelain)
    test -z "$changes" ||
        { echo "Der Deployment-Checkout enthält lokale Änderungen." >&2; exit 1; }
    git fetch origin main
    git merge --ff-only FETCH_HEAD
    git merge-base --is-ancestor HEAD FETCH_HEAD ||
        { echo "main enthält lokale Commits." >&2; exit 1; }
    status=0
    bash deploy/update.sh || status=$?
    exit "$status"
'
```

Das Skript baut das neue Binary, während der Dienst läuft. Für den Wechsel stoppt es den Dienst, sichert das alte Binary und die SQLite-Datenbank in einem gemeinsamen Verzeichnis unter `/var/backups/revistide` und prüft die Sicherung. Beim Neustart führt das Backend die Migrationen aus. Das Skript prüft den lokalen Health-Endpunkt und erwartet für eine Anfrage ohne Token an die Sammlungs-API HTTP 401. Anschließend gibt es den installierten Commit und das Sicherungsverzeichnis aus. Prüfe bei Bedarf auch die öffentliche HTTPS-Adresse und eine Lernanfrage im Frontend.

Ein eigener SQLite-Pfad und Port werden aus der laufenden Dienstkonfiguration ermittelt. Setze in `/etc/revistide.env` eine absolute Datei-URL im Format `sqlite:///absoluter/pfad.sqlite` ohne URL-Escapes oder Query-Parameter und eine Adresse wie `127.0.0.1:3100` oder `[::1]:3100`. Bei einem Pfad außerhalb von `/var/lib/revistide` muss der Dienst bereits Schreibzugriff auf das Datenbankverzeichnis haben. Wenn du Pfad oder Port änderst, starte den bestehenden Dienst neu und prüfe die Verbindung vor dem Update.

Schlägt die Sicherung fehl, versucht das Skript, den bisherigen Dienst wieder zu starten. Schlägt die Prüfung nach dem Start des neuen Binarys fehl, stoppt es den Dienst und gibt den Pfad zur Wiederherstellung aus. Eine ältere Version braucht ihre passende Datenbanksicherung, weil Migrationen und Startlogik die Datenbank bereits verändert haben können.

### Ein Update zurückrollen

Bei dieser Wiederherstellung können Änderungen seit dem Update verloren gehen. Der folgende Ablauf sichert deshalb zuerst den aktuellen Datenbankstand. Ersetze den Beispielpfad durch das ausgegebene Sicherungsverzeichnis und führe den Block auf dem VPS aus.

```sh
sudo bash -se <<'RECOVERY'
umask 077
backup=/var/backups/revistide/20261216T200000Z.ABCDEFGH
binary=/opt/revistide/revistide-server
exec 9>/var/backups/revistide/.update.lock
flock -n 9
database=$(cat -- "$backup/database-path")
test -s "$database"
test -x "$backup/revistide-server"
test -s "$backup/database.sqlite"
test "$(sqlite3 -batch -bail "$backup/database.sqlite" 'PRAGMA integrity_check;')" = ok

systemctl stop revistide.service
current=$(mktemp -d /var/backups/revistide/before-restore.XXXXXXXX)
(cd "$current" && sqlite3 -batch -bail "$database" '.backup database.sqlite')
test -s "$current/database.sqlite"
test "$(sqlite3 -batch -bail "$current/database.sqlite" 'PRAGMA integrity_check;')" = ok
printf 'Aktueller Datenbankstand gesichert unter %s\n' "$current/database.sqlite"

staged=$(mktemp "${binary}.restore.XXXXXXXX")
trap 'rm -f -- "$staged"' EXIT
install -m 755 -- "$backup/revistide-server" "$staged"
(cd "$backup" && sqlite3 -batch -bail "$database" '.restore database.sqlite')
mv -fT -- "$staged" "$binary"
systemctl start revistide.service
RECOVERY
```

Prüfe anschließend den HTTPS-Health-Endpunkt und den Lernstand im Frontend. Bei Startfehlern zeigt `sudo journalctl -u revistide.service -n 100` die letzten Meldungen.

## Konsistente SQLite-Sicherung erstellen

Das Paket `sqlite3` brauchst du für Updates und manuelle Sicherungen. Lege als Administrator ein geschütztes Backup-Verzeichnis an. Die Online-Backup-Funktion erzeugt auch im WAL-Modus eine konsistente Sicherung. Ersetze bei einem eigenen Datenbankpfad den Standardpfad in den folgenden Befehlen:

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
