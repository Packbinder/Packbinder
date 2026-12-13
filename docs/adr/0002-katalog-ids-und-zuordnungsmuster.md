# ADR 0002: Katalog-IDs und Zuordnungsmuster

- **Status:** angenommen mit dem Spec-Nachtrag (Oliver gibt frei, 19.10.2026)
- **Datum:** 19.10.2026
- **Aufgabe:** TCG-1, vor dem Detailplan M3b
- **Entscheide Oliver (19.10.2026):**
  - Offen für weitere Spiele, auch kleine, um in Lücken zu stoßen.
  - Weg B, also Register und Paket statt berechneter IDs: unabhängig von heutigen und künftigen Quellen, und Packbinder kann selbst Datenlieferant werden.
  - Ein festes Muster, egal welche Quelle, mit mehreren Preisen je Produkt.
  - Ein eigenes Daten-Repo für Register und Zuordnungen (Betriebsinterna).

## Kontext

Spec §5.1 verlangt gleiche Packbinder-IDs auf allen Instanzen, damit Exporte zwischen Instanzen passen und der Umzug
aus PKMN Studio geht. Berechnete IDs (Weg A) hingen an fremden Schlüsseln: MTGJSON hat seine `uuid` schon einmal neu
erzeugt (`mtgjsonV4Id`), und bei TCGdex ist die Set-ID zugleich der Set-Code.

M3a ist außerdem an mehreren Stellen auf Cardmarket zugeschnitten:
- Sealed-Datensätze tragen `cardmarketIdProduct` und `cardmarketCategory`.
- Preis-Schlüssel kennen nur `source: 'cardmarket'` mit `trend`, `trend-holo` und `trend-foil`.
- `catalog_price_key` erlaubt genau einen Preis je Variante.
- Das Manifest hat ein festes Feld `cardmarket.idGame`.

Für weitere Quellen und mehrere Preise trägt das nicht.

## Entscheidung

### 1. Das Muster: Objekt, Schlüssel, Werte

Jedes Spiel und jede Produktart folgt denselben drei Schichten.

1. **Objekt**: Packbinder-ID, Spiel, Art und Identität. Das Objekt kennt keine Quelle.
   - **ID:** ULID aus dem Register. Lokal angelegt `l_` + ULID, bis ein Beleg die Register-ID bringt.
   - **Arten in v0.1:** `set`, `card`, `sealed`. Eine neue Art (z. B. Zubehör) kommt über Migration, Spec-Nachtrag und Vertrags-Tests, nie still.
   - **Identität:** Set = Spiel + Code; Karte = Spiel + Set + Nummer (`number_key`); Sealed hat keine natürliche Identität. Die Identität erkennt Dubletten und Kollisionen, **sie belegt nie, dass zwei Objekte dasselbe sind** (Ausnahme Set-Umzug, Fall 3).
2. **Schlüssel**: beliebig viele je Objekt, je Schlüssel `(Schlüsselraum, Quelle, externe ID)`.
   - Schlüsselräume: `set` und `item` (Karte und Sealed).
   - Ein Schlüssel gehört höchstens einem Objekt.
   - **Wie viele je Quelle:** Das Quellen-Modul legt fest, ob ein Objekt bei ihm einen oder mehrere aktive Schlüssel hat (`keys: one | many`, Standard `one`). Mehrere braucht es z. B. für EAN je Sprache eines Sealed-Produkts oder für eigene Cardmarket-Produkte je Variante (Pokémon-Erstauflage, Magic Foil/Etched), damit „Aus der Cardmarket-URL lernen“ auch diese Produkte findet.
   - **Aktiv und früher:** Bei `one` hat ein Objekt je Quelle höchstens **einen aktiven** Schlüssel. Das Register hält daneben **frühere** Schlüssel (Status `former`, mit Datum des Wechsels), und das Paket gibt sie mit. So findet eine ältere Instanz, die noch den alten Schlüssel `A` kennt, nach einem Wechsel `A → B` über `A` dieselbe ID. Ein früherer Schlüssel bleibt seiner ID zugeordnet und wird nicht an ein anderes Objekt vergeben, **außer er war eine Fehlzuordnung**.
   - **Widerrufen:** Eine Fehlzuordnung (aktiv oder früher) wird per PR mit Grund auf `revoked` gesetzt. Ein widerrufener Schlüssel belegt nichts mehr, das Paket gibt ihn als widerrufen mit, und er darf danach der richtigen ID zugeordnet werden. Unterschied zu `former`: `former` heißt „die Quelle hat gewechselt, war aber richtig“, `revoked` heißt „war falsch“.
   - Katalogquellen, Preisquellen, Produktlisten, EAN und später eigene Community-IDs sind gleichrangig. Sealed-Dubletten erkennt jeder gemeinsame Schlüssel, nicht nur die Cardmarket-`idProduct`.
3. **Werte**:
   - **Felder** tragen ihre Herkunft (Quelle oder `packbinder`). Ob ein Feld weitergegeben werden darf, entscheidet die Herkunft (Abschnitt 2).
   - **Preise sind eine eigene Spur.** Ein Preis-Schlüssel ist (Objekt, Variante oder leer bei Sealed, Quelle, externe ID, Preisfeld), **mehrere je Variante**, eindeutig je (Objekt, Variante, Quelle, Preisfeld). Ein Preisfeld darf Zusatzangaben tragen (Zustand, Sprache, Grading), so passen auch Quellen mit Preisen je Zustand oder Grading und `trend` neben `avg30`. v0.1 nutzt davon nur Cardmarket `trend`, `trend-holo` und `trend-foil`; Primärschlüssel und Paketformat `catalog/v1` werden aber gleich so angelegt.
   - **Preispunkte:** (Quelle, externe ID, Preisfeld, Währung, Tag, Wert); die Währung legt das Preisfeld der Quelle fest.
   - **Bewertung:** Sie nimmt je Variante die erste Quelle mit Wert aus der Reihenfolge der Instanz und zeigt die Quelle an jeder Zahl. Es gibt keinen Rückfall zwischen Varianten, und ohne ausgewiesenen Kurs wird nicht umgerechnet. Eine Summe aus mehreren Quellen oder Währungen zeigt die Anteile getrennt. **v0.1:** nur Cardmarket in EUR (Spec §7.1 unverändert).

### 2. Quellen sind Module

- **Ort:** Jede Quelle ist ein Quellen-Modul unter `modules/sources/<quelle>/`. Cardmarket wird das erste Quellen-Modul, keine Kern-Quelle mehr.
- **Was ein Quellen-Modul festlegt:**
  - Rechte: Modelle und freigegebene Felder `packageFields`, darunter `keys` für die eigenen externen IDs.
  - Fähigkeiten: Katalog, Produktliste, Preise; bei Preisen die Preisfelder mit Währung.
  - Hosts, Abstand zwischen Abrufen und Quellenangabe je Sprache.
  - Bei Preisen und Produktlisten einen Lader nach demselben Vertrag wie Spiel-Module.
- **Spiel-Modul:** nennt seine Quellen und deren Einstellungen je Spiel, statt `cardmarket.idGame` als festes Feld: `sources: { cardmarket: { idGame: 6 }, tcgdex: {} }`, dazu `primarySource` und je Variante die Preis-Schlüssel-Regeln je Quelle.
- **Gate:** Der Kern nennt keine Quelle beim Namen, wie schon kein Spiel. Kern-Quellen gibt es nicht mehr.
- **Alles Quellenspezifische liegt im Quellen-Modul:** Kategorien der Produktliste und ihre Abbildung auf Kern-Kategorien, die Spiel-Kennung der Quelle (bei Cardmarket `idGame`), welcher Schlüssel ein Sealed-Produkt aufnimmt, Auflösung von Produkt-URLs und erzeugte Produktlinks (Spec §6, §7.3). Ein Vertrags-Test mit einer vollständig erfundenen Quelle ohne Cardmarket beweist die Entkopplung.
- **Erweiterbar ohne Kernänderung:** Eine weitere Preisquelle ist ein Quellen-Modul plus Preis-Schlüssel-Regeln im Spiel-Modul. **Technisch möglich heißt nicht freigegeben:** Jede neue Quelle braucht eine Rechteentscheidung nach ADR 0001. Heute gilt dort je Quelle: TCGplayer direkt ist ausgeschlossen; TCGCSV nur optional und aus per Vorgabe, nie weitergegeben (öffentliche Dateien ohne Schlüssel, spiegelt TCGplayer); tcgapi.dev und PokemonPriceTracker nur mit eigenem Schlüssel des Betreibers und aus per Vorgabe; für eBay-Verkäufe gibt es keinen freigegebenen Weg (Browse API und Seitenabruf sind ausgeschlossen); ein eigener Preis (z. B. aus Community-Meldungen) braucht keine fremde Freigabe.

### 3. Register und Paket

- **Werkstatt getrennt:** Ein eigenes Daten-Repo hält Register, Zuordnungen und Sperrliste, baut das Paket täglich und hält die dauerhafte
  Bau-Instanz (Betriebsinterna).
  - Der Code für Bau, Prüfung und Format liegt offen im App-Repo (AGPL); das Daten-Repo nutzt ihn auf einem festen Commit.
- **Ergebnis offen:** Das signierte Paket liegt unter `https://data.packbinder.com/catalog/v1/`, eine Indexdatei verweist auf die Dateien je Version.
  - Das Paket enthält ein **vollständiges ID-Verzeichnis** (jede je vergebene ID mit Spiel, Art und Status, auch IDs, deren Objekte gerade zurückgehalten werden) und alle freigegebenen aktiven und früheren Schlüssel. Daraus lassen sich IDs und freigegebene Zuordnungen wiederherstellen; nicht wiederherstellbar sind zurückgehaltene Schlüssel und die Sperrliste.
  - **Lizenz der Daten: CC BY-NC 4.0 ab dem ersten Paket** (Oliver, 19.10.2026). Die Daten werden bereitgestellt, ohne Gewähr für Richtigkeit, Verfügbarkeit und Fortbestand; kommerzielle Nutzung nur mit einer Lizenz von uns, ein späteres Bezahlangebot bleibt möglich.
    - **Zusätzliche Erlaubnis:** Packbinder-IDs selbst dürfen frei verwendet werden, auch in Exporten, anderen Programmen und kommerziell. Ohne diese Erlaubnis würden Export, Wiederherstellen und Umzug an der NC-Klausel hängen.
    - **Übernommene Felder** behalten die Lizenz ihrer Quelle (ADR 0001); die MIT-Hinweise von TCGdex und MTGJSON liegen bei. NC gilt für unsere Zusammenstellung und unsere eigenen Felder.
    - **Unwiderruflich je Version:** Jede veröffentlichte Paketversion bleibt unter CC BY-NC 4.0; künftige Versionen und neue Datensätze können andere Bedingungen bekommen.
    - **Folge für Betreiber:** Wer Packbinder kommerziell betreibt, braucht für das Paket eine Lizenz von uns oder lädt den Katalog selbst aus den Quellen; die App selbst bleibt AGPL.
    - Die externe Fachprüfung entfällt (Entscheid Oliver 28.11.2026); stattdessen interne Codex-Prüfung je Quelle: Nachweis.
    - Code bleibt AGPL.
  - **Daten und Infrastruktur getrennt:** Das Paket unter `data.packbinder.com` sind die Daten. Eine Schnittstelle unter `api.packbinder.com` ist ein eigener Dienst mit eigenen Bedingungen und kann später bezahlt angeboten werden (Oliver).
  - `api.packbinder.com` bleibt frei für eine spätere echte Schnittstelle, auch als MCP-Server für Agenten (Oliver, später).
- **Jede Instanz** liest das Paket im Job `catalog-sync` vor dem Quellen-Abgleich ein. Jedes Image bringt das letzte Paket für den Start ohne Netz mit. **`CATALOG_PACKAGE=off`** schaltet Download und mitgeliefertes Paket ab; die App läuft dann vollständig mit `l_`-IDs aus den Quellen (Abnahmepunkt).

**Paketinhalt je Schicht:**

| Schicht | Im Paket | Lizenz |
| --- | --- | --- |
| Objekt | ID-Verzeichnis (jede ID mit Spiel, Art, Status), Identitätsfelder (Set-Code, Nummer), Set-Verweis, Kern-Kategorie | eigene Felder; IDs frei, sonst CC BY-NC |
| Schlüssel | aktive, frühere und widerrufene Schlüssel der Quellen mit `keys` in `packageFields` | Zuordnung ID ↔ Schlüssel: siehe Abschnitt Lizenz |
| Werte: Felder | Stammdaten mit Herkunft, nur wenn die Quelle sie freigibt | Lizenz der Quelle (MIT bei TCGdex, MTGJSON) |
| Werte: Preise | Preis-Schlüssel (welche externe ID und welches Feld je Variante), **keine Preise** | eigene Zuordnung, CC BY-NC |
| — | Slugs, Sperrliste, zurückgehaltene Schlüssel | nicht im Paket |

**Lizenz im Einzelnen:**
- **NC und unsere kommerzielle Lizenz gelten nur für unsere eigenen Felder und die Zusammenstellung.** Fremdfelder richten sich nach ihrer Quelle; MIT-Felder sind für jeden auch kommerziell frei.
- **Jedes Bezahlangebot** für Daten oder `api.packbinder.com` braucht vorher einen Folge-ADR zu ADR 0001. Die Weitergabe von Cardmarket-Feldern stützt ADR 0001 auf „ohne Einnahmen“, und Ravensburger untersagt Entgelte; **Cardmarket- und LorcanaJSON-Felder gehören deshalb nie in ein bezahltes Angebot.** Bezahlbar bleiben eigene Daten und die Infrastruktur.
- **Weitergabe im Image (Entscheid Oliver, 19.10.2026):** Zusätzliche Erlaubnis, das unveränderte Paket als Teil des offiziellen Images weiterzugeben, auch durch Hoster mit Einnahmen (z. B. PikaPods, GHCR). Sonst dürfte ein bezahlter Hoster das Image nicht anbieten.
- **Zuordnung frei (Entscheid Oliver, 19.10.2026):** Frei sind die IDs, das ID-Verzeichnis und die Zuordnung ID ↔ Quell-Schlüssel, damit fremde Werkzeuge importieren und zuordnen können und Packbinder-IDs zum Standard werden. Unter NC bleiben die kuratierten Felder (Kategorien, Set-Verweise, Preis-Schlüssel), Community-Daten und künftige Datensätze.
- **Beiträge Dritter (Entscheid Oliver, 19.10.2026):** Wer Daten zum Daten-Repo beiträgt, stellt sie unter CC0, sodass wir sie unter jeder Lizenz weitergeben können. Das gilt nur für Daten; für Code bleibt es bei „keine CLA“.

## Grundsätze

1. **Eine Packbinder-ID wird einmal vergeben und nie geändert, gelöscht oder neu vergeben.** Das Register wird nur
   ergänzt; eine Prüfung sichert das vor jedem Push und in jedem PR des Daten-Repos.
2. **Ein Schlüssel gehört höchstens einer ID**, je Schlüsselraum.
3. **Zusammengeführt wird nur bei positivem Schlüssel-Beleg**, nie über Name oder Identität allein. Ein Schlüssel, den nur eine unbestätigte Nutzerangabe liefert (z. B. eine Cardmarket-URL ohne eindeutigen Treffer, Spec §6), ist kein Beleg. Einzige Ausnahme
   ist der Set-Umzug (Fall 3) mit allen dort genannten Bedingungen; auch er ersetzt nie einen widersprechenden Schlüssel.
4. **Das Paket nimmt einer Instanz nichts.** Es vergibt IDs durch Umbenennen an Ort und Stelle (Verweise folgen per
   `ON UPDATE CASCADE`) und füllt leere Felder; was die Instanz selbst geladen hat, bleibt. Konflikte ändern nichts.
5. **Was nicht ins Paket darf, kommt auch nicht ins Daten-Repo.** Zuordnungen und Sperren nennen nur Schlüssel von
   Quellen, deren `packageFields` `keys` enthält. Slugs stehen in keinem von beiden; jede Instanz leitet sie ab.
6. **Ein Paket gilt nur signiert, vollständig geprüft und nicht älter als der Stand der Instanz.** Ein Spiegel kann so kein altes, gültig signiertes Paket mit inzwischen widerrufenen Zuordnungen unterschieben. Geschrieben wird erst nach der Prüfung, und das Einlesen ist
   idempotent: Ein abgebrochener Lauf wird mit derselben Version zu Ende geführt.
7. **Erst das Register, dann die Bau-Instanz.** Neue IDs und neue Schlüssel bestehender IDs werden erst ins Daten-Repo
   gepusht, dann in der Bau-Instanz angewandt. Scheitert der Push, bleibt die Bau-Instanz unverändert.

## Fälle

| # | Fall | Was passiert |
| --- | --- | --- |
| 1 | Neues Set oder Produkt erscheint in der Quelle | Der nächste Tageslauf vergibt IDs. Instanzen, die vorher abgeglichen haben, haben `l_…`; das nächste Einlesen benennt sie über den Schlüssel um. Wer danach abgleicht, legt sie gleich mit Paket-ID an. |
| 2 | Quelle ändert den Schlüssel eines Objekts (neue MTGJSON-`uuid`) | Gleiche Identität und ein zweiter Beleg (eigener Schlüssel einer anderen Quelle, oder Zuordnung des neuen Schlüssels) → der neue Schlüssel wird aktiv, der alte `former`, die ID bleibt; beides kommt ins Register (Grundsatz 7). Ohne Beleg: Kandidat im Bau-Bericht, Korrektur mit einer Zuordnungs-Zeile per PR. |
| 3 | Quelle benennt ein Set um (TCGdex: Set-ID = Code) | **Erkennen:** Erscheint ein neues Set, dessen Karten über Schlüssel anderer Quellen überwiegend Karten eines bestehenden Sets treffen, hält der Bau es zurück (keine ID, Eintrag „möglicher Set-Umzug“ im Bericht). **Entscheiden:** eine Zuordnungs-Zeile „neuer Set-Schlüssel → alte Set-ID“ mit der ausdrücklichen Angabe `numbering: same`, per PR geprüft. **Anwenden** (Bau-Instanz und jede Instanz): Set-Schlüssel wird aktiv, der alte `former`, der Code folgt der Quelle. Je Karte übernimmt das bestehende Objekt den neuen Schlüssel nur, wenn die Nummer gleich ist und kein Schlüssel einer anderen Quelle widerspricht; jede andere Karte wird Kandidat. Hat eine Instanz das neue Set schon getrennt angelegt (Zielkollision), ändert sie nichts und meldet einen Konflikt; aufgelöst wird er mit dem Zusammenlegen ab M4. Ohne `numbering: same` (z. B. beim Quellwechsel, Fall 4) gilt die Nummer nicht als Beleg, und jede Karte braucht einen eigenen Schlüssel-Beleg. |
| 4 | Eine Quelle fällt weg, ein Modul nimmt eine andere Hauptquelle | Ein Abgleich-Skript schlägt Set-Zuordnungen vor (Code, Name, Datum, Anteil gemeinsamer Schlüssel anderer Quellen), als **ein** PR im Daten-Repo zum Prüfen. Danach greifen Fall 3 und Fall 2, die IDs bleiben. Das Skript entsteht, wenn der Fall eintritt. |
| 5 | Neue zusätzliche Quelle (Katalog oder Preise) | Neues Quellen-Modul. Ihre Schlüssel werden an bestehende IDs ergänzt, wenn ein vorhandener Schlüssel das Objekt belegt. Preis-Schlüssel kommen dazu, keiner wird ersetzt. |
| 6 | Mehrere Preise für ein Produkt | Je Quelle und Preisfeld ein Preis-Schlüssel je Variante. Die Bewertung nimmt die Reihenfolge der Instanz und zeigt die Quelle. Preispunkte tragen die Währung. |
| 7 | Fehlzuordnung im Register | Zeile per PR auf `revoked` setzen (mit Grund) und, falls bekannt, den Schlüssel der richtigen ID zuordnen; eine Sperr-Zeile verhindert, dass der Bau die falsche Zuordnung wieder ergänzt. Sind A und B verschiedene Produkte, bleiben beide IDs bestehen. Das Zusammenlegen zweier verteilter Paket-IDs ist mit M4c umgesetzt: Ein append-only Register-Alias (`aliases/<spiel>.jsonl`) verbindet Objekte desselben Spiels und derselben Art, mit den Konfliktregeln aus dem M4-Plan C1. Variante oder `keys: one` widersprechen → keine Teiländerung, protokollierter Konflikt. Ein Alias belegt die Übertragung der Schlüssel auf das Ziel ohne zusätzlichen Widerruf; nur neue Alias-Zeilen gegenüber `--base` werden in `catalog:check` bei Schlüssel-Widerruf am Endpunkt oder unterschiedlichen aktiven Schlüsseln derselben `keys: one`-Quelle auf beiden Objekten abgelehnt (Entscheid Orchestrator). Spätere Schlüssel-Widerrufe sperren bestehende Aliase nicht; Bau und Verifier prüfen keinen Endpunkt-Ausschluss. Lokale Alias-Konflikte bleiben unangewandt und stehen als „Alias-Konflikt“ im Baubericht (`newFindings`), der Bau läuft weiter. Unterschiedliche Produkte werden weiterhin per Widerruf/Sperre korrigiert und bleiben getrennt. Vor v0.1 gibt es keine fremden Instanzen. |
| 8 | Rückweg aus ADR 0001 (Cardmarket widerspricht der Weitergabe) | Alle betroffenen Felder aus den `packageFields` des Quellen-Moduls nehmen, also Namen **und** `keys`. Dann fehlen Cardmarket-Namen und -Schlüssel im nächsten Paket, die Schlüssel-Zeilen verschwinden per PR aus dem Daten-Repo (Grundsatz 5). Objekte ohne verbleibenden freigegebenen Schlüssel fehlen im Paket; ihre IDs bleiben im Register, in der Bau-Instanz und im ID-Verzeichnis. Eigene IDs und unabhängig erlaubte Daten bleiben. Instanzen behalten, was sie selbst geladen haben. |
| 9 | Instanz startet ohne Netz | Mitgeliefertes Paket: Spiele, deren Felder frei sind, vollständig. Lorcana nur mit IDs; die Objekte entstehen beim ersten Abgleich, gleich mit Paket-ID. |
| 10 | Unser Projekt ruht, jemand forkt | Instanzen behalten das letzte Paket; Neues bekommt `l_…`. Technisch lassen sich IDs und freigegebene Zuordnungen aus dem Paket wiederherstellen. Ein Fork darf sie unter CC BY-NC 4.0 nicht-kommerziell weiterverbreiten, die IDs selbst frei. |
| 11 | Eigenes Produkt eines Nutzers (M4) | Bleibt `l_…`, bis ein Schlüssel es eindeutig belegt. |
| 12 | Nutzer schreibt auf eine gerade umbenannte ID (M4) | Kern-Kommandos lösen Katalog-IDs über den Alias auf, bevor sie schreiben. Bestandsverweise folgen per `ON UPDATE CASCADE`; ein Gate erzwingt das für jede Tabelle mit Verweis auf den Katalog. |
| 13 | Export aus Instanz X, Wiederherstellen in Y (M4) | Paket-IDs passen direkt; umbenannte `l_…`-IDs löst der Alias auf, der Rest kommt als lokales Produkt. |
| 14 | Signierschlüssel planmäßig wechseln | Die App nimmt jeden Schlüssel aus `catalog/keys/*.pub`. Erst trägt ein Image den neuen Schlüssel, dann signiert der Lauf mit ihm, dann fliegt der alte mit einem späteren Image heraus. |
| 14a | Signierschlüssel kompromittiert | Notfall, eine Rotation reicht nicht. Neuer Schlüssel und ein App-Update, das den alten entfernt und ihn als gesperrt führt; Pakete mit dem alten Schlüssel nimmt die neue App nicht mehr an. Instanzen mit altem Image nehmen solche Pakete weiter an, bis sie aktualisieren; ein Angreifer bräuchte dafür zusätzlich den Download-Weg (`data.packbinder.com` oder `CATALOG_URL`). Hinweis an Betreiber über Projektseite und Release-Notiz; das Update ist Pflicht. |
| 15 | Abbruch mitten im Tageslauf | Der Push des Registers kommt vor jeder Änderung an der Bau-Instanz (Grundsatz 7). Hochgeladen wird erst in einen neuen Versionsordner, zuletzt wird die Indexdatei atomar ersetzt. Der nächste Lauf räumt halbe Versionsordner weg. |
| 16 | Spiel wird eingeschaltet, während ein Abgleich läuft | Der Job merkt einen Nachlauf vor und startet ihn nach seinem Ende, auch ohne Netz für den Paketteil. |
| 17 | Neue Produktart oder neues Spiel | Neues Spiel = neues Spiel-Modul nach demselben Vertrag. Neue Art = Spec-Nachtrag. **Eine Karte ist ein Druck, nicht eine Seite:** Doppelseitige Karten sind ein Objekt (MTGJSON liefert je Seite einen Eintrag mit derselben Nummer). Die Nummer stammt aus der Quelle; fehlt sie dort (alte japanische Drucke), vergibt das Modul eine stabile Ersatznummer. Gradings (PSA, BGS), Einzelstücke und Seriennummern sind Merkmale am Bestand, keine eigenen Objekte; das Katalogobjekt ist der Druck. Zubehör ist nicht vorgesehen. Sprachfassungen mit eigenem Set (japanisch) bekommen eigene Set-Schlüssel; sind die Set-IDs einer Quelle nicht über alle Sprachen eindeutig, trägt die Quelle eine Sprachkennung (z. B. `tcgdex:ja`). Beziehungen zwischen Objekten (Inhalt eines Bundles, Sprachfassung, Neuauflage) kommen später als eigene Spur dazu, nie in die Identität. |
| 18 | Spiel ohne jede offene Quelle | Packbinder wird die Quelle: Quellen-Modul `packbinder`, Objekte per PR im Daten-Repo mit Herkunft `packbinder`, das Paket ist für dieses Spiel der Lader. `primarySource` darf `packbinder` sein. |

## Folgen

- **M3a-Vertrag wird umgestellt, bevor weitere Module entstehen.**
  - Quellen-Module mit Cardmarket als erstem.
  - Sealed und Preise über allgemeine Schlüssel; `keys: one | many` je Quelle.
  - `catalog_price_key` eindeutig je (Objekt, Variante, Quelle, Preisfeld).
  - Migration aller Fremdschlüssel auf Katalog-IDs zu `ON UPDATE CASCADE` (heute `no action`), mit dem Migrationsweg für Tabellenneubau.
  - Erstauflagen und andere eigene Cardmarket-Produkte je Variante werden Schlüssel, nicht nur Preis-Schlüssel.
  - Pokémon zieht mit.
  - Danach werden Magic, Lorcana und die Sealed-Module gleich auf das Muster gebaut. Der Detailplan M3b wird darauf neu geschnitten.
- **Neue Teile:** Daten-Repo mit täglichem Lauf, `data.packbinder.com` als Ablage der Pakete, ein Signaturschlüssel.
- **Risiko Sealed-Spiele:** Sealed-Module haben als einzigen Schlüssel die Cardmarket-`idProduct`. Widerspricht Cardmarket (Fall 8), stecken ihre gemeinsamen IDs nur noch in der Bau-Instanz. Deshalb wird die Bau-Instanz gesichert (Pflicht), und mittelfristig helfen eigene Schlüssel wie EAN aus eigener Erfassung.
- **Umfang v0.1:** Muster, Quellen-Module, Gate und Vertrags-Test mit erfundener Quelle, Paketformat `catalog/v1` mit allen Feldern (`former`, `revoked`, Sperrliste) und `CATALOG_PACKAGE=off` jetzt. Beim Set-Umzug reichen in v0.1 Erkennen und Zurückhalten; das Anwenden kommt, wenn der Fall eintritt. Täglicher Lauf, `data.packbinder.com` und Schlüsselwechsel müssen erst zum Öffentlichwerden stehen; für die Abnahme reichen ein Paket im Image und ein lokal laufender Bau.
- **Umgesetzt in M4c:** Register-Alias für zwei verteilte Paket-IDs; optionale signierte `aliases.jsonl.gz` in `catalog/v1`, transaktionaler Import und Anwendung in der Bau-Instanz. Nachweis und Abweichungen.
- **Verschoben:**
  - Abgleich-Skript für einen Quellwechsel, wenn der Fall eintritt.
  - Weitere Preisquellen und Umrechnung nach v0.1.
- **Packbinder wird Datenlieferant:** Das Paket stellt Register und eigene Felder bereit, unter der Datenlizenz aus Abschnitt 3 und mit den Lizenzhinweisen der Quellen; für Spiele ohne offene Quelle kann Packbinder selbst die Quelle werden.

## Entscheid Oliver 28.11.2026

Die Auflage einer externen Prüfung von LICENSE-DATA entfällt. Sie wird durch die interne Codex-Prüfung
vom 28.11.2026 ersetzt: Ergebnis,
Inventar und Entscheidungen.
Dies ist keine juristische Freigabe. Die Risikoübernahme und Gegenmaßnahmen stehen im
Nachtrag zu ADR 0001.
