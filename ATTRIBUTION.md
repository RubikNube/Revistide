# Quellen und Änderungen

Revistide verwendet die Länderkarte, die Zoom-/Gestensteuerung und den deutschen Katalog von WorldQuiz. Der Katalog enthält 198 Länder und Gebiete. Revistide nutzt Länder, Kontextflächen, Flüsse und Gewässer aus der SVG-Karte sowie geografische Berg- und Stadtpunkte. Die Kartenansicht ist an React angepasst. WorldQuiz selbst bleibt unverändert.

Anwendungscode und übernommene Kartensteuerung: GPL-3.0-or-later (siehe LICENSE). Natural-Earth-Geometrie: Public Domain. Länderdaten und ihre abgeleitete Datenbank: ODbL. Ausgangssnapshot, abgeleiteter Katalog und ODbL-Lizenztext liegen unter frontend/public/data bzw. frontend/public/licenses. Die Originaldaten wurden am 16. November 2026 für WorldQuiz gebündelt.

Die lokalen Länderflaggen unter frontend/public/assets/flags stammen unverändert aus WorldQuiz: Flagpedia / Flagcdn, Public Domain, abgerufen am 16. November 2026; Kosovo, Taiwan und Westsahara ergänzt am 17. November 2026. Die Länderkarte zeigt Flaggen, Hauptstadt, Fläche, Bevölkerung mit Bezugsjahr und kurze Informationstexte aus dem mitgelieferten Katalog.

Vollständige Originalnachweise: [WorldQuiz-ATTRIBUTION.md](docs/WorldQuiz-ATTRIBUTION.md). Für die ausgelieferten Länder-Assets: [Quellen im Frontend](frontend/public/licenses/ATTRIBUTION.md). Berg- und Stadtfotos werden nicht mit ausgeliefert. Die zusätzlich übernommenen Fluss-, Berg-, Gewässer- und Stadtkataloge sowie Quellstände liegen unter frontend/public/data. Dynamische Ortsmarker verwenden die Equal-Earth-Projektion aus WorldQuiz.


Die editierbaren geografischen Originale unter server/data/geography werden aus den mitgelieferten Koordinaten und Katalogen abgeleitet. Flusskorrekturen und die Zuordnung zusätzlicher Meeresregionen bleiben erhalten. d3-geo (ISC-Lizenz) projiziert die GeoJSON-Geometrien in Equal Earth; importierte Koordinaten und Eigenschaften bleiben beim Rendern unverändert. SVG-Pakete bleiben für alte Runden verfügbar.

Die PWA-Buildgenerierung, der Service Worker und zugehörige Cache-Tests wurden aus WorldQuiz übernommen und an Revistide, Vite und die Backend-Abhängigkeit angepasst (GPL-3.0-or-later).

## Regionale Kartenpakete

[UsaQuiz](https://github.com/RubikNube/UsaQuiz) und [BayernQuiz](https://github.com/RubikNube/BayernQuiz) liefern die regionalen Kartengeometrien, Fragen, Fakten und Bilder. Das Konvertierungsskript übernimmt aus den Karten nur die Pfade und Punktpositionen. Es wandelt die US-Flaggen in PNG-Dateien um.

Das Feld `credits` enthält die Quellen, Lizenzen und Bildnachweise der Ausgangsprojekte. Du findest diese Angaben unter **Lernen → Quellen und Bildnachweise**.

**Färöer-Inseln** verwendet die Inselumrisse aus dem Datensatz **Oyggjar**. Data from the Faroese Environment Agency, Umhvørvisstovan. Der Datensatz wurde am 17. Dezember 2026 über den Webservice abgerufen. Die einzelnen Wikimedia-Commons-Fotos sind mit Urheber und Lizenz im Paket nachgewiesen. [Oyggjar-Webservice](https://gis.us.fo/arcgis/rest/services/oyggjar/us_oyggjar/MapServer/0) · [Nutzungsbedingungen](https://www.foroyakort.fo/um-foeroyakort/terms-and-conditions-in-english)

**Mecklenburg-Vorpommern** nutzt die [Digitalen Verwaltungsgrenzen MV](https://www.laiv-mv.de/Geoinformation/Geobasisdaten/Verwaltungsstrukturen/) vom 1. Oktober 2026 für Kreise und Inseln. ©GeoBasis-DE/MV/CC BY 4.0 (Quelle verändert) · [Lizenz](https://creativecommons.org/licenses/by/4.0/). Die vereinfachten Gewässer stammen aus dem [Geofabrik-Auszug](https://download.geofabrik.de/europe/germany/mecklenburg-vorpommern.html) von [© OpenStreetMap-Mitwirkenden](https://www.openstreetmap.org/copyright) und stehen unter der [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Das Paket enthält für alle sieben Kartenebenen die Einzelnachweise der Fotos und Stadtwappen von Wikimedia Commons. Die Wappen sind als PNG-Dateien eingebunden.
