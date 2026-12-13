# Revistide – Karte und Daten

Revistide verwendet die Länderkarte und Kartenbedienung des benachbarten WorldQuiz-Projekts (GPL-3.0-or-later). Der Katalog enthält 198 Länder und Gebiete mit deutschen Namen, Kartenankern und Wikipedia-Links. Beim ersten Start übernimmt das Backend die Länderprofile in SQLite.

Revistide nutzt die Länder-, Fluss- und Gewässerebenen der SVG-Karte sowie die Berg- und Stadtkoordinaten aus WorldQuiz. React steuert die Kartenbedienung und legt geografische Punkte mit derselben Equal-Earth-Projektion über die Karte. Der Server speichert die Lernfortschritte. Berg- und Stadtfotos werden nicht mitgeliefert. Weitere Kataloge und Quellstände liegen unter public/data; die vollständigen Quellen stehen in [WorldQuiz-ATTRIBUTION.md](WorldQuiz-ATTRIBUTION.md). Dieser ursprüngliche Nachweis nennt auch Fotos, die Revistide nicht mitliefert.

## Flaggen (Public Domain)

Die lokalen SVG-Dateien unter assets/flags stammen unverändert aus WorldQuiz, ursprünglich von [Flagpedia / Flagcdn](https://flagpedia.net/download). Abruf: 16. November 2026; Kosovo, Taiwan und Westsahara ergänzt am 17. November 2026. Flagpedia stellt diese Flaggendarstellungen als frei nutzbare Public-Domain-Dateien bereit. Die Länderinformationen und Flaggen werden lokal ausgeliefert.

Die Länderdatenbank wird unter ODbL bereitgestellt. Mitgeliefert werden der angepasste Katalog, der Ausgangssnapshot und der ODbL-Lizenztext. Natural-Earth-Geometrie steht unter Public Domain. Anwendungscode und Kartenbedienung bleiben unter GPL-3.0-or-later.

- [Länderkatalog](../data/countries.json)
- [Ausgangsdaten](../data/countries-source.json)
- [ODbL-Lizenz](ODbL.txt)
- [GPL-Lizenz](GPL-3.0.txt)

## Ursprüngliche Quellenangaben

## Länderdaten (ODbL)

Die Datenbank basiert auf [mledoze/countries](https://github.com/mledoze/countries),
abgerufen am 16. November 2026. Sie steht unter der
[Open Database License (ODbL)](ODbL.txt).
Die angepasste Datenbank wird ebenfalls unter ODbL bereitgestellt:
[countries.json](../data/countries.json). Der unveränderte Ausgangssnapshot
ist als [countries-source.json](../data/countries-source.json) enthalten.
Änderungen: Auswahl der 198 Quizziele, deutsche Namen und Hauptstadtangaben,
Kontinentzuordnung, Kartenanker und kurze deutsche Informationstexte.
Die Lizenz der Datenbank ist unabhängig von der GPL-Lizenz des Anwendungscodes.

Die Auswahl umfasst die [193 UN-Mitglieder](https://www.un.org/en/about-us/member-states)
und die [Beobachterstaaten Heiliger Stuhl und Palästina](https://www.un.org/en/about-us/non-member-states).
Der Heilige Stuhl wird auf der Karte durch Vatikanstadt dargestellt.
Zusätzlich sind Kosovo, Taiwan und Westsahara auswählbar (insgesamt 198 Ziele).
Die Statushinweise orientieren sich an den Angaben zur
[Anerkennung Kosovos](https://www.bundestag.de/resource/blob/959762/WD-2-038-23-pdf.pdf),
zur [Taiwan-Frage](https://www.auswaertiges-amt.de/de/newsroom/2545960-2545960)
und zum [UN-Status Westsaharas](https://www.un.org/dppa/decolonization/en/nsgt/western-sahara).
Kapitalangaben können mehrere Funktionen unterscheiden. Flächen sind ungefähre
Werte aus dem Snapshot und keine fortlaufend aktualisierten Messungen.
Wikipedia-Links dienen zum Weiterlesen; es werden keine Artikeltexte kopiert.

Primäre Kontinente: Amerika ist in Nordamerika (einschließlich Mittelamerika
und Karibik) und Südamerika unterteilt. Russland ist Europa zugeordnet;
Türkei, Zypern, Armenien, Aserbaidschan, Georgien und Kasachstan Asien.
Weitere Staatsgebiete außerhalb des Hauptkontinents ändern die Zuordnung nicht.

## Karte (Public Domain)

[Natural Earth](https://www.naturalearthdata.com/), Admin 0 Countries, 1:50m,
abgerufen am 16. November 2026 aus
[natural-earth-vector](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_admin_0_countries.geojson).
[Nutzungsbedingungen: Public Domain](https://www.naturalearthdata.com/about/terms-of-use/).
Der unveränderte Geometriesnapshot wird im ursprünglichen WorldQuiz-Projekt als `assets/data/world-source.geojson` geführt.
Darstellung in Equal-Earth-Projektion (Šavrič, Patterson und Jenny, 2018).
Die Einwohnerzahlen der Länderprofile verwenden die Felder `POP_EST` und
`POP_YEAR` dieses Snapshots. Es sind gerundete Schätzungen von 2017–2020;
das jeweilige Bezugsjahr wird neben der Einwohnerzahl angezeigt.

Die Karte folgt den [De-facto-Grenzen von Natural Earth](https://www.naturalearthdata.com/about/disputed-boundaries-policy/).
Diese Darstellung ist keine Aussage über die völkerrechtliche Anerkennung.
Separate umstrittene Kontextgebiete sind gestrichelt dargestellt. Kosovo, Taiwan
und Westsahara besitzen auswählbare Profile mit Hinweisen zu ihrem Status.
Abhängige Gebiete und die Antarktis bleiben Kartenkontext. Kleine Staaten
und Inselgruppen besitzen zusätzliche Auswahlpunkte. Kartenumrisse sind
generalisiert und nicht zur Navigation geeignet.


## Geografische Darstellung

GeoJSON-Geometrien werden mit d3-geo in Equal Earth projiziert. d3-geo, d3-array und internmap stehen unter ISC; die [Lizenztexte](d3-geo.txt) werden mit ausgeliefert. Gebündelte geografische Originale werden aus den oben genannten Quellständen abgeleitet. Benutzeränderungen werden in SQLite gespeichert; SVG-Geometriepakete bleiben für ältere Runden erhalten.
