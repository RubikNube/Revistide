# Inhalte erstellen

Unter **Meine Listen** kannst du Fragenlisten anlegen, bearbeiten, als JSON exportieren oder neue Listen importieren. Ein Import erstellt immer eine neue Sammlung. Stabile Eintrags-IDs gelten innerhalb dieser Sammlung.

Wenn du eine vorhandene Liste aktualisieren willst, verwende den Editor oder `PUT /api/v1/collections/{id}`. Bei einem fehlerhaften Import speichert die Anwendung keine Daten. Die Fehlermeldung nennt den betroffenen Eintrag.

Die Vorlage liegt in [examples/collection.json](../examples/collection.json). Das maschinenlesbare Format steht in [collection.schema.json](collection.schema.json). Du kannst beide Dateien auch über die Oberfläche öffnen.

Für Importe gelten diese Grenzen:

- Maximal 5 MB pro Anfrage
- Maximal 5000 Fragen pro Liste
- Zeichenlimits zählen Unicode-Zeichen.
- IDs sind innerhalb einer Liste eindeutig. Sie enthalten 1–100 ASCII-Buchstaben, Ziffern, Bindestriche oder Unterstriche.
- Der Import unterstützt Formatversion 1 mit `multiple_choice` oder `map`.

## Beispiel-Prompt für KI

> Erstelle eine deutsche Fragenliste zu [THEMA] als JSON nach dem beigefügten Revistide-Schema. Jeder Eintrag benötigt eine eindeutige stabile ID, eine eindeutige Frage, eine kurze richtige Antwort und optional einen passenden HTTPS-Wikipedia-Link. Falsche Antwortoptionen werden von der Anwendung aus den Antworten der anderen Fragen gewählt. Verwende deshalb möglichst Antworten derselben Kategorie und keine mehrdeutigen Fragen. Erzeuge mindestens vier unterschiedliche Antworten. Du kannst auf Sammlungsebene optional `cover_image` mit einer direkten HTTPS-URL zu einem passenden, frei nutzbaren Bild ergänzen. Erfinde keine Bild-URLs; lasse das Feld weg, wenn keine verlässliche URL bekannt ist. Gib ausschließlich JSON aus.

Prüfe vor dem Lernen die fachliche Richtigkeit und die Wikipedia-Links. Revistide führt keine KI-Aufrufe aus und lädt keine Wikipedia-Inhalte. Links öffnen einen neuen Tab. Während einer Quizfrage erscheinen sie erst nach der Antwort.

## Antwortoptionen und Inhaltsänderungen

Bei der Auswahl falscher Antwortoptionen normalisiert die Anwendung Groß-/Kleinschreibung und Leerraum. Dadurch zählen doppelte Antworttexte nur einmal. Es gibt höchstens vier Optionen. Bei zwei oder drei unterschiedlichen Antworten gibt es entsprechend weniger Optionen.

Du kannst Listen mit nur einer unterschiedlichen Antwort speichern und lesen. Im Stil Multiple Choice kannst du für diese Listen kein Quiz starten. Mit **Antwort eingeben** genügt bereits eine Frage. Wenn eine bereits gelernte Liste später zu wenige unterschiedliche Antworten enthält, pausieren ihre verfügbaren Wiederholungen. Ergänze die Liste, um diese Wiederholungen fortzusetzen.

Wenn du eine Frage oder Antwort änderst, erhöht die Anwendung die Inhaltsversion. Sie setzt nur den aktiven Lernstand dieses Eintrags zurück. Änderungen an Titel oder Link erhalten den Lernstand.

Entfernte Einträge verschwinden aus den aktiven Wiederholungen. Die Antwortstatistik und die damaligen Inhalte bleiben erhalten. Inhaltsänderungen beenden offene Runden mit dieser Sammlung. Ein alleiniger Wechsel des Antwortstils erhält offene Runden und Lernstand; bestehende Wiederholungen behalten ihren ursprünglichen Stil. So verwendet die Anwendung keine alten Antwortoptionen weiter.

## Weitere Aufgabenarten entwickeln

### Backend

Implementiere `TaskHandler` in `server/src/tasks.rs` mit `validate`, `generate` und `check`. Registriere die neue Kennung in `handler`.

Eine gespeicherte Aufgabe enthält eine stabile ID, Sammlungs-ID, Aufgabenart, Inhaltsversion und JSON-Payload. Die Generierung liefert eine interne Frage mit Auflösung. `Question::public` gibt nur die Felder aus, die der Quizbildschirm braucht. Erst das gespeicherte Feedback gibt die Auflösung frei.

### Frontend

Registriere eine React-Komponente in `taskViews` in `frontend/src/components/TaskView.tsx`. Ergänze bei Bedarf neue Lernansichten und Inhaltseditoren. Bei unbekannten Aufgabenarten zeigt die Anwendung eine verständliche Meldung.

Neue importierbare Formate benötigen ein Schema und eine Validierung im Backend. Der Import unterstützt Multiple-Choice-Listen und Kartenfragen.

### Gemeinsame Funktionen

Alle Aufgabenarten nutzen dieselbe Rundenverwaltung, Transaktionen, Antwortstatistik und Zustandsmaschine für Wiederholungen. Beim ersten Start legt das Backend die Länder aus dem mitgelieferten WorldQuiz-Katalog in SQLite an. Anwendung und Build benötigen das benachbarte WorldQuiz-Projekt nicht.

## Kartenfragen

Das Beispiel [map-collection.json](../examples/map-collection.json) kann direkt importiert werden. Kartenfragen verwenden `task_type: "map"`; jede Frage enthält `id`, `question`, `map_id`, `answer_feature_id` sowie optional `viewport_id` und `wikipedia_url`. Eine Sammlung darf unterschiedliche Karten referenzieren, enthält aber nur eine Aufgabenart. Bereits eine gültige Kartenfrage reicht für ein Quiz.

`GET /api/v1/maps` liefert die verfügbaren Karten und ihre aktuellen Versionen. Die Metadaten unter `/api/v1/maps/{id}/{version}` nennen Feature-IDs, Labels und Kartenausschnitte. Antworten wählen vordefinierte Flächen oder Punktmarker. Die Auflösung bleibt im Backend, bis eine Antwort gespeichert wurde.

Kartenlisten unterstützen Lernen, Quiz, Wiederholen, JSON-Import/-Export und Löschen. Ein visueller Editor ist noch nicht enthalten. Bearbeitungen erfolgen über `PUT /api/v1/collections/{id}` im selben JSON-Format. Die Aufgabenart kann dabei nicht geändert werden. Änderungen an Frage, Karte, Antwortmerkmal oder Ausschnitt setzen den Lernstand der betroffenen Frage zurück; Titel und Wikipedia-Link erhalten ihn. Importe erzeugen weiterhin eine neue Sammlung.

### Kartenpakete hinzufügen

Karten werden mit dem Server ausgeliefert. Lege SVG und JSON-Metadaten unter `server/data/maps/` ab und registriere das Paar mit `Map::new` in `server/src/maps.rs`. Es gibt keinen Upload und kein Nachladen fremder Kartenanbieter.

Metadaten enthalten `id`, `title`, `features` und `viewports`. Ein Feature hat eine stabile `id`, ein `label` und optional `anchor: [x, y]`. Ein Ausschnitt ist unter einer frei wählbaren Kennung als `{ "x": 0, "y": 0, "width": 100, "height": 100 }` gespeichert. Alle Koordinaten verwenden das SVG-Koordinatensystem.

Das SVG benötigt den SVG-Namespace und eine gültige `viewBox`. Selektierbare Elemente tragen `data-feature-id="..."`. Mehrere Elemente dürfen dieselbe Feature-ID haben, etwa Inselgruppen. Jede deklarierte ID muss im SVG vorkommen; unbekannte SVG-Feature-IDs werden abgelehnt. Labels, Tastaturfokus und Auswahlzustände ergänzt der Renderer. Hintergrundelemente tragen kein Feature-Attribut. Punktmarker verwenden eine Gruppe mit `class="marker"` und Kreise mit `marker-hit` bzw. `marker-dot`; diese Klassen halten Auswahlpunkte beim Zoomen bedienbar. Für andere Geometrien unterstützt der Renderer normale SVG-Flächen und Linien mit Feature-IDs.

Die Paketversion ist der SHA-256-Hash aus den JSON- und SVG-Bytes. Änderungen an Geometrie, Labels, Ankern oder Ausschnitten erzeugen eine neue URL. Feature-IDs müssen bei rein visuellen Änderungen stabil bleiben. Der Server validiert Pakete beim Start; aktive SVG-Inhalte wie Skripte und externe Verweise sind unzulässig.

Neue Fragen verwenden die erste registrierte Version einer Karten-ID. Gespeicherte Runden behalten ihre Version. Wenn bestehende Runden weiter funktionieren sollen, behalte ältere SVG-/JSON-Paare registriert und stelle die neueste Version voran. Fehlende Versionen liefern 404; der Browser ersetzt sie nicht stillschweigend. Alte Länder-Runden ohne Kartenreferenz verwenden die aktuelle Weltkarte; Länder-IDs, Lernstände und Versuche bleiben erhalten.

Kartenmetadaten und SVGs werden authentifiziert mit `Cache-Control: private, max-age=31536000, immutable` ausgeliefert. Der Browser darf sie über Seitenaufrufe hinweg cachen. Der Frontend-Lader bündelt parallele Anforderungen und trennt seinen Speicher nach Backend-Verbindung und Version. Dies ermöglicht keine Offline-Quizrunden.

## Titelbilder

Jede eigene Sammlung kann ein optionales `cover_image` auf Sammlungsebene besitzen, sowohl bei Multiple Choice als auch bei Kartenfragen. Es erscheint über dem Titel unter **Meine Listen**, über die gesamte Kartenbreite und 160 Pixel hoch. Die Anzeige schneidet bei Bedarf mittig zu; die gespeicherte Datei behält ihre Proportionen.

Eine KI kann eine direkte HTTPS-Bild-URL ergänzen, zum Beispiel `"cover_image": "https://images.example.org/europa.webp"` (Beispieladresse durch eine echte Bild-URL ersetzen). Nutze Bilder mit passenden Nutzungsrechten. Verlinkte Bilder benötigen eine Internetverbindung; Revistide lädt sie direkt im Browser ohne Referrer und kopiert sie nicht auf den Server.

Über **Titelbild** kannst du eine URL eingeben, ein Bild hochladen, ersetzen oder entfernen. PNG, JPEG und WebP bis 10 MiB sind möglich. Uploads werden im Browser ohne Vergrößerung auf höchstens 1024 Pixel an der längsten Seite reduziert und als WebP, ersatzweise JPEG, mit höchstens 512 KiB gespeichert. Transparenz wird bei JPEG weiß hinterlegt. Speichern übernimmt das Bild, Abbrechen verwirft Änderungen. Im Frageneditor gibt es dieselben Bildfelder.

Uploads werden als Bild-Daten-URL mit der Sammlung in SQLite gespeichert und beim JSON-Export eingebettet. Dadurch bleiben sie beim Übertragen der JSON-Datei erhalten. Bildänderungen über **Titelbild** erhalten Lernstand und laufende Runden. Ältere JSON-Dateien ohne Bild bleiben gültig; vollständiges Ersetzen über die API ohne `cover_image` entfernt ein vorhandenes Bild.

## Antworten eingeben

Wähle im Listeneditor unter **Antwortstil** zwischen **Multiple Choice** und **Antwort eingeben**. Neue Listen verwenden zunächst Multiple Choice. Import und Export unterstützen dafür das optionale Feld `answer_style` mit `multiple_choice` oder `typed`; das Importformat und die Fragen bleiben ansonsten unverändert.

Bei getippten Antworten werden Groß-/Kleinschreibung und zusätzliche Leerzeichen ignoriert. Enthalten beide Antworten mindestens fünf Buchstaben, ist ein eingefügter, fehlender, ersetzter oder benachbart vertauschter Buchstabe erlaubt. Satzzeichen und normalisierte Leerzeichen müssen gleich bleiben. Antworten mit Zahlen und kurze Antworten müssen nach der Normalisierung exakt stimmen. Nach dem Prüfen zeigt die Anwendung die gespeicherte Schreibweise an.


## Punktbasierte Ortslisten

Unter **Meine Listen → Neue Liste → Listenart → Orte auf der Karte** lassen sich Berge, Sehenswürdigkeiten oder beliebige andere Orte erstellen. Name, Breitengrad (−90 bis 90) und Längengrad (−180 bis 180) sind erforderlich. Frage, Kontinent, Beschreibung und Wikipedia-Link sind optional. Die Vorschau zeigt gültige Punkte auf der Weltkarte. Ohne eigene Frage lautet sie „Wo liegt {Name}?“. Ein Ort reicht für eine Quizrunde.

[Beispiel für Ortslisten](../examples/point-collection.json): Formatversion 1, `task_type: "point_location"`, `title` und `items`. Jeder Eintrag enthält `id`, `name`, `latitude`, `longitude` sowie optional `question`, `continent`, `description`, `wikipedia_url`. Koordinaten sind benannte Zahlen in Grad, keine SVG-Anker. Kontinente sind Afrika, Asien, Europa, Nordamerika, Südamerika und Ozeanien. Ohne Kontinent gehört ein Ort nur zum Welt-Pool. Unterschiedliche Orte dürfen dieselben Koordinaten haben; mit der Tastatur sind beide erreichbar.

Import und Export verwenden dasselbe Format. Eigene Ortslisten unterstützen Lernen, Quiz, Wiederholen und Titelbilder. Namen, Fragen und Koordinaten bestimmen den Lerninhalt: Änderungen setzen den Lernstand des jeweiligen Eintrags zurück. Beschreibungen, Kontinente und Wikipedia-Links erhalten ihn. Inhaltsänderungen beenden offene Runden mit der Liste; frühere Antwortstatistiken bleiben erhalten. Neue Kategorien benötigen keine neue Aufgabenart oder Karte. Einträge mit gleicher ID in unterschiedlichen Listen haben getrennte Lernstände.

Die Punktdarstellung verwendet die Equal-Earth-Projektion der mitgelieferten Weltkarte. Kartenpakete bleiben unveränderlich; dynamische Punkte werden aus gespeicherten geografischen Koordinaten darübergelegt. Generierte Fragen speichern ihre auswählbaren Punkte und Kartenreferenz, damit die Darstellung beim Fortsetzen erhalten bleibt.

## Welt-Quizthemen

Die eingebaute Sammlung enthält Länder, Hauptstädte, Flaggen, Einwohnerzahlen, Flüsse, Berge, Ozeane und Meere, Seen und berühmte Städte. Berge und Städte nutzen dieselbe generische Punktaufgabe wie eigene Ortslisten. Flüsse und Gewässer nutzen Linien-/Flächenpakete. Der gemischte Modus verteilt bis zu zehn Fragen über die verfügbaren Themen und verwendet jedes Ziel höchstens einmal. Länderfragen teilen sich dabei einen Zielpool. Kontinentale Runden enthalten keine Meeresfragen; der reine Meeresmodus wird weltweit gespielt. Eigene Ortslisten bleiben separate Quizthemen und werden in der globalen Wiederholung berücksichtigt.


## Ebenen in der Welt-Lernkarte

Unter **Lernen** lassen sich im Bereich **Kartenebenen** Länder, Flüsse, Berge, Ozeane und Meere, Seen und Städte gleichzeitig einblenden. Eigene Ortslisten erscheinen als zusätzliche Ebenen mit ihren Listennamen. Ein Klick oder Enter/Leertaste öffnet die passenden Informationen. Die Region fokussiert die Karte; andere sichtbare Ziele bleiben erkundbar. Beim Umschalten bleiben Zoom und Position erhalten.

Standardmäßig sind Länder aktiv. Die Ebenenauswahl bleibt beim Navigieren zwischen Ansichten erhalten; nach dem Neuladen gilt wieder der Standard. Ausgeschaltete Ebenen sind nicht anwählbar. Landflächen bleiben als Hintergrund und als Grenze für Meeresflächen bestehen. Eigene Ebenen verwenden stabile unterschiedliche Farben und getrennte Feature-Identitäten, auch wenn mehrere Listen dieselben Eintrags-IDs enthalten. Änderungen und Löschungen werden beim erneuten Öffnen der Lernansicht berücksichtigt. Erkunden verändert keinen Lernfortschritt.


## Editierbare geografische Sammlungen (Version 2)

Geografische Inhalte werden als GeoJSON-Features in SQLite gespeichert. Lernkarte und Quiz verwenden dieselben Datensätze. **Meine Listen** enthält die direkt bearbeitbaren gebündelten Listen Flüsse, Berge, Ozeane & Meere, Seen und Städte sowie eigene geografische Listen. Die Länder-Sammlung bleibt geschützt.

Unter **Neue Liste → Geografische Liste** lassen sich Point, MultiPoint, LineString, MultiLineString, Polygon und MultiPolygon erfassen. Punkte haben beschriftete Breitengrad-/Längengradfelder; Formen verwenden ein JSON-Feld für die GeoJSON-Koordinatenliste. Es gibt keine Zeichenwerkzeuge. GeoJSON verwendet WGS84 `[Längengrad, Breitengrad]`; Polygonringe müssen geschlossen sein und dürfen Löcher enthalten. Mehrteilige Geometrien gehören zu einem Quiz-Ziel. Der Import prüft maximal 5000 Features, 250000 Koordinaten und die bestehende Requestgrenze von 5 MiB. Zusätzliche beschreibende Eigenschaften bleiben erhalten.

Native Dokumente enthalten `schema_version: 2`, `task_type: "geographic"`, `title`, `items` und optional `geography` und `cover_image`. Ein Eintrag ist ein GeoJSON-Feature mit stabiler `id`, `geometry` und `properties.name`; optional sind `question`, `description`, `wikipedia_url`, `region` und beliebige weitere Eigenschaften. Ohne Frage wird „Wo liegt {Name}?“ verwendet. [Beispiel](../examples/geographic-collection.json).

`geography` enthält `style` (Farbe, Punktsymbol, Linienbreite, Flächendeckkraft), `render_plane` (`above_land` oder `below_land`), `order`, `worldwide`, `include_in_mixed` und `fields` (Schlüssel, Beschriftung, optionale Einheit). Das Informationsfenster rendert diese Felder ohne kategoriespezifischen Code. Ein leerer Pool bleibt bearbeitbar, ist aber nicht quizbereit. Neue eigene Listen sind standardmäßig nicht Teil gemischter Runden; das lässt sich pro Liste aktivieren.

Standard-GeoJSON-FeatureCollections können ebenfalls importiert werden. Die Oberfläche zeigt zunächst eine Feldzuordnung für Name, Beschreibung, Wikipedia-Link und Kontinent, anschließend den Editor mit Kartenvorschau. Fehlende IDs werden erzeugt, numerische IDs in Text umgewandelt; doppelte IDs werden abgewiesen. Native Exporte erhalten Einstellungen und Eigenschaften; **GeoJSON exportieren** liefert eine Standard-FeatureCollection.

Änderungen an Name, Frage oder Geometrie erhöhen die Inhaltsversion und setzen nur betroffene Wiederholungen zurück. Beschreibung, Links, zusätzliche Eigenschaften und Darstellungsänderungen erhalten Lernstand und offene Runden. Materiale Änderungen beenden betroffene Runden, auch alte Runden mit früherer Sammlungszuordnung. Historische Antworten bleiben erhalten. Geometrie-Snapshots werden versioniert aufbewahrt, damit gespeicherte Runden ihre Darstellung behalten.

**Archivieren** blendet geografische Listen und ihre Fragen aus, bewahrt aber Wiederholungen und Statistiken. Das Archiv bietet **Aktivieren**. Für gebündelte Listen zeigt **Original wiederherstellen** zunächst hinzugefügte, geänderte und entfernte Features an. Die Bestätigung stellt das aktuell mitgelieferte Original einschließlich Darstellung und Quizeinstellungen wieder her. Upgrades überschreiben keine bearbeiteten Listen; sie aktualisieren nur die verfügbare Originalversion.

Vorhandene Punktlisten werden automatisch auf Version 2 migriert. Bestehende Aufgaben-IDs, Lernstände und gespeicherte Runden bleiben erhalten; alte Handler und SVG-Pakete bleiben für diese Runden sowie bestehende `map`-Importe verfügbar. Die neue Anwendung benötigt keine benachbarte WorldQuiz-Installation. `python3 server/scripts/bundle-geography.py` erstellt die unveränderlichen Originaldokumente aus den mitgelieferten Quellständen neu.
