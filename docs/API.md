# HTTP API

Die Basis der API ist `/api/v1`. Sende JSON-Anfragen mit `Content-Type: application/json`. Wenn `REVISTIDE_API_TOKEN` gesetzt ist, benötigen alle Endpunkte unter dieser Basis `Authorization: Bearer <token>`.

`GET /api/health` ist öffentlich und enthält keine Lerninhalte. CORS beschränkt Browserzugriffe auf `REVISTIDE_ALLOWED_ORIGINS`.

| Methode | Pfad                       | Verhalten                                                                 |
| ------- | -------------------------- | ------------------------------------------------------------------------- |
| GET     | `/collections`             | Aktive Sammlungen einschließlich ihrer Lerninhalte                        |
| POST    | `/collections`             | Neue Fragenliste im Importformat erstellen                                |
| POST    | `/collections/import`      | Atomarer Import als neue Sammlung                                         |
| GET     | `/collections/{id}`        | Sammlung mit `id`, `title`, `builtin`, `task_type`, `items`, `quiz_ready` |
| PUT     | `/collections/{id}`        | Eigene Liste vollständig ersetzen und stabile Item-IDs erhalten           |
| DELETE  | `/collections/{id}`        | Eigene Liste und aktive Wiederholungen archivieren. Historie erhalten.    |
| PUT     | `/collections/{id}/cover` | Nur das Titelbild ändern; Lernstand und laufende Runden erhalten |
| GET     | `/collections/{id}/export` | Fragenliste im dokumentierten Importformat                                |
| POST    | `/sessions`                | Runde mit bis zu zehn unterschiedlichen Fragen starten                    |
| GET     | `/sessions/active`         | Offene Runde oder `null`                                                  |
| GET     | `/sessions/{id}`           | Runde einschließlich gespeichertem Feedback                               |
| DELETE  | `/sessions/{id}`           | Runde beenden und bisherige Antworten behalten                            |
| POST    | `/sessions/{id}/answers`   | Aktuelle Antwort atomar prüfen und speichern                              |
| POST    | `/sessions/{id}/next`      | Nach einer gespeicherten Antwort weitergehen                              |
| GET     | `/progress`                | Statistik, offene Fehler, Termine und Serverzeit                          |

## Runde starten

Starte eine Runde mit `{"mode":"quiz","collection_id":"countries","region":"Europa"}` oder `{"mode":"review"}`. Ohne Region gilt `Welt`.

Normale Quizrunden wählen Fragen zufällig aus der Sammlung. Für Wiederholungen gilt diese Reihenfolge:

- Fehler ohne richtige Antwort
- Fehler mit einer richtigen Antwort
- Älteste fällige Wiederholungen

Der Server mischt die ausgewählten Fragen. Die Auswahl bleibt während der Runde unverändert. Eine neue Runde beendet die vorherige offene Runde.

Die API-Antwort für eine Runde enthält `id`, `mode`, `region`, `cursor` (ab 0), `completed` und `questions`.

Öffentliche Fragen enthalten `id`, `task_type`, `prompt`, `options` (`id`, `label`) und `response`. Zu Beginn ist dieses Feld `null`.

## Antworten und fortfahren

Sende eine Antwort mit `{"question_id":"...","selected":"..."}`. Bei Multiple Choice enthält `selected` die Options-ID, die der Server erzeugt hat. Bei Ländern enthält es die stabile Länderkennung, z. B. `de`.

Das Feedback enthält `selected`, `correct`, `expected`, `answer_label` und optional `wikipedia_url`. Die API gibt die aktualisierte Runde zurück. Wenn du dieselbe Frage erneut beantwortest, gibt die API das erste Ergebnis zurück. Statistik und Termine bleiben dabei unverändert.

Sende `{"question_id":"..."}`, um fortzufahren. Du kannst dieselbe Anfrage erneut senden, ohne eine weitere Frage zu überspringen. Nach der letzten Frage schließt der Server die Runde ab. Du kannst unbeantwortete Fragen nicht überspringen. Ein Abbruch speichert keine zusätzliche Antwort.

## Termine und Speicherung

Alle Termine sind Unix-Zeitstempel in Millisekunden. Ein Tag dauert 24 Stunden. Der Server entscheidet, wann eine Wiederholung fällig ist.

Der Server speichert Antwort, Inhaltssnapshot, Wiederholungszustand und Rundenfeedback gemeinsam in einer SQLite-Transaktion. Nach einem Fehler kannst du dieselbe Anfrage erneut senden.

## Fehler und Zugriff

| Fehler                                 | HTTP-Status |
| -------------------------------------- | ----------- |
| Validierungsfehler                     | 400         |
| Fehlender oder falscher Token          | 401         |
| Nicht gefunden                         | 404         |
| Nicht mehr aktive oder geänderte Frage | 409         |
| Datenbankfehler                        | 500         |

Fachliche Fehler liefern `{"error":"deutsche Meldung"}`. Das HTTP-Framework weist ungültige JSON-Typen und zu große Request-Bodys zurück. Antworten enthalten keine internen Datenbankfehler oder Tokens.

Authentifizierte Clients können Inhalte und Lösungen im Lernmodus abrufen. Die Anwendung ist für die persönliche Nutzung bestimmt. Es gibt keine Prüfungsaufsicht und keine Mehrbenutzerrollen.

## Versionierte Karten

Alle Kartenendpunkte verwenden dieselbe Bearer-Authentifizierung und CORS-Regelung wie die übrige API.

| Methode | Pfad | Antwort |
| --- | --- | --- |
| GET | `/api/v1/maps` | Aktuelle Karten mit `id`, `title`, `version` |
| GET | `/api/v1/maps/{id}/{version}` | `id`, `title`, `version`, `features`, `viewports` |
| GET | `/api/v1/maps/{id}/{version}/svg` | `image/svg+xml` |

Die versionierten Endpunkte setzen private, unveränderliche Cache-Header für ein Jahr; unbekannte Karten oder Versionen liefern 404. Der Katalog wird frisch geladen. Sammlungen liefern ihre tatsächliche `task_type`; die Länder-Sammlung liefert außerdem `map` und `map_viewports` für die Lernansicht und Regionsauswahl.

Öffentliche Kartenfragen enthalten zusätzlich `map: { id, version, viewport_id? }`. Das Feld nennt weder die erwartete Feature-ID noch das interne Aufgaben-Payload. Antworten verwenden unverändert `{ question_id, selected }`, wobei `selected` die Feature-ID ist. Feedback enthält `expected` und `answer_label` wie bisher.

Sammlungsendpunkte akzeptieren und exportieren Formatversion 1 mit `task_type: "map"` und den in [CONTENT.md](CONTENT.md#kartenfragen) beschriebenen Einträgen. Der Import ist atomar; unbekannte Karten, Features oder Ausschnitte werden zurückgewiesen. Aufgabenartwechsel über PUT sind unzulässig.

## Titelbilder

Sammlungsantworten enthalten `cover_image` als Zeichenkette oder `null`. Im Importformat Version 1 ist das Feld optional; Exporte lassen es bei fehlendem Bild weg. Erlaubt sind HTTPS-URLs ohne Zugangsdaten (maximal 4096 Zeichen) und Base64-Daten-URLs für PNG, JPEG oder WebP mit höchstens 1024 Pixeln pro Seite und 512 KiB decodierten Dateibytes. Der Server prüft Bildformat und decodierbaren Inhalt. Er lädt keine entfernten Bilder herunter.

`PUT /collections/{id}/cover` erwartet `{"cover_image":"https://images.example.org/europa.webp"}` oder zum Entfernen `{"cover_image":null}` und liefert die aktualisierte Sammlung. Das Feld ist erforderlich. Dieser Endpunkt ändert ausschließlich das Titelbild; Aufgaben, Wiederholungen und Runden bleiben erhalten. Eingebaute Sammlungen sind nicht bearbeitbar. Es gelten dieselben Authentifizierungsregeln wie für die anderen API-Endpunkte.

`POST /collections`, Import und vollständiges `PUT /collections/{id}` akzeptieren ebenfalls `cover_image`. Beim vollständigen Ersetzen wird ein ausgelassenes Feld wie `null` behandelt. Die vorhandene Grenze von 5 MiB für den gesamten JSON-Request gilt weiterhin.

## Antwortstil für Fragenlisten

Textlisten (`task_type: "multiple_choice"`) unterstützen auf Sammlungsebene `answer_style: "multiple_choice" | "typed"`. Das Feld wird gespeichert und exportiert; fehlt es beim Erstellen, Importieren oder vollständigen Ersetzen, gilt `multiple_choice`. Karten und Länder bleiben unverändert. Ein alleiniger Stilwechsel erhält Inhaltsversionen, Lernstand und offene Runden. Neue Quizrunden verwenden den gespeicherten Stil.

Sessionfragen enthalten `answer_style`. Bei `typed` sind `options` leer; die Lösung wird erst mit dem Feedback ausgeliefert. `selected` enthält den eingegebenen Text (1–500 Zeichen, nicht nur Leerraum). Der Server ignoriert Groß-/Kleinschreibung und zusätzlichen Leerraum. Ab fünf Buchstaben in beiden Antworten akzeptiert er einen eingefügten, fehlenden, ersetzten oder benachbart vertauschten Buchstaben. Satzzeichen und normalisierte Leerzeichen müssen übereinstimmen; bei Zahlen ist nur der normalisierte exakte Vergleich erlaubt. Feedback zeigt immer die gespeicherte Lösung.

Bereits eine Textfrage genügt für eine Runde im Stil `typed`. Multiple Choice benötigt weiterhin mindestens zwei unterschiedliche Antworten. Wiederholungen speichern den ursprünglichen Antwortstil bis zum Abschluss ihres Lernzyklus. Spätere Quizantworten ändern diesen Stil nicht. Bestehende Text-Wiederholungen und gespeicherte Fragen ohne Stil verwenden Multiple Choice. Der Lernstand bleibt je Frage gemeinsam.


## Welt-Themen und dynamische Orte

`POST /sessions` akzeptiert optional `topic` für die eingebaute Sammlung `countries`: `country` (Standard), `capital`, `flag`, `population`, `river`, `mountain`, `marine`, `lake`, `city`, `mixed`. `mode` bleibt `quiz` oder `review`. Marine erzwingt die Region Welt. Sessions liefern `topic`; Fragen liefern ihr eigenes `topic`, auch in gemischten Runden und Wiederholungen. Sammlungen liefern `quiz_topics` mit `id`, `label` und `worldwide`.

Ortslisten verwenden `task_type: "point_location"` und das [dokumentierte Importformat](CONTENT.md#punktbasierte-ortslisten). Die bestehenden Erstellungs-, Bearbeitungs-, Import-, Export- und Löschendpunkte unterstützen sie. Fragen enthalten eine versionierte Weltkartenreferenz und `point_features` mit `id`, `label`, `latitude`, `longitude` aller auswählbaren Orte des jeweiligen Themas. Diese Kandidaten sind im Rundensnapshot gespeichert. Antworten senden deren stabile lokale `id` als `selected`; Länderflächen sind hier keine gültige Antwort. Lösungen erscheinen erst in `response`, inklusive optionaler `description`.

Flaggenfragen liefern zusätzlich den lokalen Assetpfad `flag`. Einwohnerfragen liefern vier numerische Antworttexte und zufällige Options-IDs. Kartenmetadaten können die optionale Auswahlstrategie `selection` (`shape`, `river`, `anchor`) angeben; bestehende Pakete bleiben kompatibel.


## Ebenen für die Lernkarte

`GET /learning/layers` liefert authentifiziert sechs eingebaute Geografieebenen und alle aktiven eigenen Ortslisten. Eine Ebene enthält `id`, `title`, `builtin`, `kind` (`country`, `map`, `point_location`), `selection` (`shape`, `river`, `anchor`), `features`, optional `color` und eine versionierte `map`-Referenz. Features enthalten `id`, `label` und verfügbare Beschreibungen, Wikipedia-Links oder geografische Koordinaten; Länder enthalten zusätzlich ihr `country`-Profil. Feature-IDs gelten innerhalb ihrer Ebene. Eigene Ebenen heißen `collection:{Sammlungs-ID}`. Der Katalog wird frisch geladen und enthält weder Quizfragen noch Lernstände. Abrufen und Erkunden schreiben keine Antworten oder Wiederholungen.


## Geografische Sammlungen, Originale und Archiv

Die bestehenden Erstellungs-, Bearbeitungs-, Import- und Exportendpunkte akzeptieren geografische Dokumente der Version 2; siehe [Format](CONTENT.md#editierbare-geografische-sammlungen-version-2). Version-1-Punktlisten und rohe GeoJSON-FeatureCollections werden beim Import konvertiert. `GET /collections` liefert geografische Features unter `items` und die Einstellungen unter `geography`. `builtin` kennzeichnet Herkunft; `editable` kennzeichnet die Bearbeitbarkeit. Nur `countries` ist geschützt. `origin` nennt bei gebündelten geografischen Listen die Originalkennung.

- `GET /collections/{id}/baseline`: Originaldokument, Versionshash und Vorschau `changes: {added,changed,removed}`.
- `POST /collections/{id}/restore`: Gebündeltes Original atomar wiederherstellen; nur für Listen mit Original.
- `DELETE /collections/{id}`: Geografische Sammlung archivieren, aktuelle Fragen deaktivieren und offene Runden beenden. Wiederholungen und bisherige Antworten bleiben gespeichert.
- `GET /collections/archived`: Archivierte geografische Listen.
- `POST /collections/{id}/unarchive`: Bearbeiteten Stand wieder aktivieren.

Geografische Fragen haben `task_type: "geographic"`, `topic_label` und `geo: {id,version}`. Die erwartete Feature-ID bleibt privat bis zur Antwort. `selected` ist die lokale Feature-ID; die erste gespeicherte Antwort zählt. Feedback kann `details` mit Beschriftung, Wert und Einheit enthalten.

`GET /geography/{id}/{version}` liefert einen authentifizierten, unveränderlichen GeoJSON-Snapshot einschließlich Darstellungsdaten. Er verwendet `Cache-Control: private, max-age=31536000, immutable`. Alte Snapshots bleiben auch nach Bearbeitungen verfügbar. `/learning/layers` liefert für geografische Sammlungen dieselbe `geo`-Referenz und `geography`-Einstellungen; Geometrie wird erst bei Bedarf geladen. Lern- und Quizdarstellung verwenden dieselbe Projektions- und Auswahllogik. Layer-IDs und ursprüngliche Task-IDs der migrierten Themen bleiben stabil.
