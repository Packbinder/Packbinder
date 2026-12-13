# Richtung der Oberfläche: Bestandsbuch (TCG-34)

Gegengelesen: Codex (gpt-6.2-astra), trägt mit Auflagen, 8 Befunde, 8 übernommen (Präzisierungen in den Regeln 2–4, 6, 10 und Verbot 11).

**Stand:** 2026-12-05 · **Status:** freigegeben (Oliver 05.12.2026) · **Grundlage:**
Audit Dezember 2026, [DESIGN.md](../../DESIGN.md)

Farben, Logo, Theme-Format und Kontrast-Vertrag bleiben, wie sie sind. Die Richtung braucht keine neue Schrift, keine
neue Farbe und keinen neuen Theme-Schlüssel; alles Neue ist Schriftgröße, Gewicht, Abstand und Linie. Nach der Freigabe
ziehen die Regeln in die DESIGN.md (Abschnitte „Charakter“ und „Verboten“), dieses Dokument bleibt als Begründung.

## Der Gedanke

Packbinder liest sich wie ein gut gesetztes **Bestandsbuch**: oben steht die eine Zahl, um die es geht, darunter
stehen Zeilen mit feinen Linien, links der Gegenstand mit Bild, rechts sein Wert in einer sauberen Kolonne. So führen
Sammler, Archive und Auktionshäuser ihre Bestände, und es passt zum Versprechen der App: Sie bewertet, sie empfiehlt
nicht. Ein Buch ist ruhig, weil es wenig rahmt und viel ordnet.

Woran man die App danach erkennt: an der großen Wertzahl, die frei auf dem Papier steht, an den Linien statt Kästen
und daran, dass die Karte selbst zu sehen ist.

## Regeln

Jede Regel nennt in einem Satz, warum sie gilt.

### 1. Eine Hauptsache je Seite

- **Jede Seite hat genau eine Hauptsache, und die steht oben links als größtes Element.** Wer die Seite öffnet, soll
  ohne Suchen sehen, worum es geht.
- **Ist die Hauptsache eine Zahl (Übersicht, Bestand, Listen, Rückblick, Wunschliste), steht die Zahl in der Stufe
  `text-figure`, und der Seitenname wird zur kleinen Kennung darüber.** Der Name der Seite steht schon im Menü; zweimal
  groß nimmt er der Zahl den Platz.
- **Hat die Seite keine Zahl (Hinzufügen, Einstellungen, Katalog), ist der Seitentitel in `text-title` die
  Hauptsache.** Dann führt der Titel, nicht eine erfundene Kennzahl.
- **Die Hauptsache steht frei auf dem Grund, nie in einer Karte.** Ein Rahmen macht sie zu einem Kasten unter vielen.

### 2. Schriftskala

Sechs Stufen statt zehn, mit festen Namen als Klassen. Zwischen zwei benachbarten Stufen liegt mindestens ein Faktor
von 1,14, zwischen Text und Abschnitt 1,25, damit der Unterschied ohne Hinsehen trägt.

| Klasse | Rolle | Größe | Zeilenhöhe | Gewicht | Laufweite |
| --- | --- | --- | --- | --- | --- |
| `text-figure` | Zahl: die eine Hauptzahl der Seite | fließend 2,5rem bis 4,5rem (40 bis 72 px), `clamp(2.5rem, 1.25rem + 5.2vw, 4.5rem)` | 1 | 600 | -0,035em |
| `text-title` | Seitentitel | 1,75rem (28 px) | 2,125rem | 600 | -0,02em |
| `text-section` | Abschnitt, Summe eines Abschnitts | 1,25rem (20 px) | 1,75rem | 600 | -0,01em |
| `text-body` | Text: Namen, Werte in Zeilen, Fließtext, Eingabefelder | 1rem (16 px) | 1,5rem | 400 | 0 |
| `text-small` | klein: Merkmale, Beschriftungen, Tabellenköpfe, Knöpfe | 0,875rem (14 px) | 1,25rem | 400 | 0 |
| `text-note` | Fußnote: Datenstand, Quellen, Legenden | 0,75rem (12 px) | 1rem | 400 | 0 |

- **Namen und Werte in Zeilen stehen in `text-body`, nicht mehr in 14 px.** Der Gegenstand und sein Wert sind der
  Inhalt der App und verdienen die Lesegröße; kleiner ist nur, was sie beschreibt.
- **Zwei Gewichte: 400 und 600. 500 bleibt Knöpfen und Menüpunkten vorbehalten.** So steht es in der DESIGN.md, und nur
  dann hebt Halbfett noch etwas hervor.
- **Nichts ist kleiner als `text-note`.** 12 px ist die Grenze der Lesbarkeit am Handy; die Beschriftung der unteren
  Menüleiste und die Fußzeilen steigen auf diese Stufe.
- **Ein Betrag in `text-figure` bricht nicht um und schrumpft fließend mit der Breite; reicht die Breite auch bei
  40 px nicht, fällt er auf `text-title` zurück, statt abgeschnitten zu werden.** Geprüft mit 1.234.567,89 € und
  123.456.789,00 € bei 390, 320 und 312 px in der Bildschirmprobe; Überschriften (Projektseite) dürfen umbrechen.
- **Fließtext und Erklärungen laufen höchstens 65 Zeichen breit (`max-w-prose`).** Längere Zeilen verliert das Auge
  beim Zurückspringen.
- **Freie Schriftgrößen (`text-[…]`) gibt es nicht.** Eine Skala, die Ausnahmen kennt, ist keine.

Abbildung auf die Stufen der DESIGN.md:

| Stufe heute | wird | Änderung |
| --- | --- | --- |
| `display-lg` (48 px), `display-md` (36 px) | `text-figure` | zwei feste Größen werden eine fließende, größer am Bildschirm |
| `headline-lg` (30 px), `headline-md` (24 px) | `text-title` | zwei Größen werden eine (28 px) |
| `title-md` (18 px) | `text-section` | wächst auf 20 px, damit sie sich vom Text absetzt |
| `body-lg` (16 px) | `text-body` | bleibt im Wert, wird Arbeitsgröße für Namen und Werte |
| `body-md` (14 px) | `text-small` | bleibt im Wert, ist nicht mehr Arbeitsgröße, sondern Nebentext |
| `label-md` (14 px, 500) | `text-small` mit Gewicht 500 | kein eigener Name; das Gewicht bringt der Baustein (Knopf, Menüpunkt) mit |
| `label-sm` (12 px) | `text-note` | bleibt; kleinste Stufe |
| `value-tabular` (20 px, 600) | entfällt | Zahlen nehmen die Stufe ihres Ortes und tragen immer Tabellenziffern |
| `wordmark` | bleibt | gehört zum Logo |

Die Skala gilt für beide mitgelieferten Schriften (Inter, Atkinson Hyperlegible) und beide Dichten; sie nennt keine
Schrift und hängt an keinem Theme-Wert.

### 3. Zahlen und Werte

- **Die Hauptzahl ist die größte Schrift ihrer Seite; je Seite und aktiver Währung steht nur eine Zahl in dieser
  Stufe, auf der Übersicht der Sammlungswert.** Er ist der Grund, warum jemand die App öffnet, und jede Liste beginnt
  mit ihrem Teil davon. Konten mit EUR und USD zeigen zwei Köpfe; der zweite steht am Handy kompakt (Zahl und
  Zusammensetzung), damit der erste Posten bei 390 × 844 sichtbar bleibt.
- **Gilt die Zahl nicht für genau die sichtbaren Posten (Filter Set oder „Nur gegradet“ wirken nicht auf die Summe),
  nennt eine Zeile direkt an der Zahl den Bezug.** Eine Hauptzahl darf nicht mehr versprechen, als sie misst.
- **Zahlen stehen immer in Tabellenziffern und in Listen rechtsbündig an einer gemeinsamen Kante.** Nur so lassen sich
  Beträge untereinander vergleichen, ohne sie zu lesen.
- **Der Richtwert einer Zeile ist halbfett, alle anderen Beträge der Zeile sind normal.** Der Wert ist die Auskunft,
  Einstand und Differenz erklären ihn.
- **Nebenzahlen am Kopf (Einstand, Differenz, davon Karten, davon Sealed) stehen als eine ruhige Reihe neben der
  Hauptzahl auf ihrer Grundlinie, am Handy darunter: Beschriftung in `text-small`, Zahl in `text-body` halbfett.** Vier
  gleich große Kennzahlen im Raster machen die Hauptzahl zu einer von fünf.
- **Die Zusammensetzung (Marktwert, Kaufpreis-Ersatz, Stücke ohne Wert) bleibt an jeder Summe sichtbar, als Text; der
  Balken darüber ist höchstens 4 px hoch.** Die Auskunft ist Pflicht (ehrliche Summe), der Balken ist nur ihr Bild und
  darf nicht das Farbigste der Seite sein.
- **Im Balken ist der Marktanteil Pflaume, der Kaufpreis-Ersatz hat die Linienfarbe (`border`).** Grau sagt „kein
  Marktpreis“ ohne zweite Farbe und hebt sich in hell und dunkel von Pflaume ab; die Legende nennt beide beim Namen,
  Farbe trägt nie allein.
- **„kein Wert“ steht in normalem Gewicht und in Grau, nie in der Form einer Zahl.** Eine Lücke soll nicht aussehen
  wie ein Betrag.
- **Die Wertquelle steht nur an der Zeile, wenn sie vom Markt abweicht („Kaufpreis“).** Der Normalfall braucht kein
  Abzeichen, und „kein Wert“ sagt die Zahl schon selbst.
- **Keine Farbe für Gewinn und Verlust; das Vorzeichen steht als Zeichen da.** So steht es in der DESIGN.md: kein
  Börsen-Look.
- **Beträge, die der Privatmodus verdeckt, bleiben in jeder neuen Darstellung verdeckt.** Der Sichtschutz gehört zum
  Betrag, nicht zum Baustein.

### 4. Zeile oder Karte

- **Was es mehrfach gibt, ist eine Zeile: Posten, Spiele, Ordner, Sets, Treffer, Termine, Konten, Läufe.** Gleiche
  Dinge untereinander sind eine Liste, und eine Liste liest sich an Linien, nicht an Kästen.
- **Zeilen stehen auf dem Grund, getrennt durch eine Linie in `border` mit 40 % Deckkraft, ohne Fläche, Rundung und
  Schatten; die Liste beginnt und endet mit einer Linie.** Das ist das Bild des Buchs und spart je Zeile einen Rahmen.
- **Eine Zeile ordnet sich immer gleich: links Bild und Name mit Merkmalen darunter, rechts die Zahlen, ganz rechts die
  Handlungen.** Wer eine Liste kennt, kennt alle.
- **Die Namensspalte nimmt den Platz, den die Zahlen übrig lassen.** Lange Namen brechen dann in zwei statt in vier
  Zeilen.
- **Führt eine Zeile genau an ein Ziel, ist die ganze Zeile das Ziel und trägt rechts einen kleinen Pfeil; hat sie
  mehrere (Suchtreffer: Gegenstand und Hinzufügen), bleibt der Name der Link und jede Handlung einzeln fokussierbar.** Der Pfeil ist
  das einzige Zeichen, das am Handy sagt: Hier geht es weiter.
- **Eine Karte (Fläche `card` mit Rundung) gibt es nur für ein eigenständiges Werkzeug, das man als Ganzes bedient:
  Formular, Diagramm, Dialog, Anmeldung, die Karte zum Prüfen.** Dort trennt die Fläche das Werkzeug vom Lesestoff.
- **Karten haben überall fünf Einheiten Innenabstand (20 px bei `normal`, 18 px bei `compact`).** So steht es in der DESIGN.md; heute sind es 12, 16, 20
  und 28 px.
- **Keine Karte in einer Karte, keine Karte nur für Überschrift und Zahl.** Verschachtelte Rahmen sind Lärm, und eine
  Zahl braucht keinen Kasten.
- **Am Handy bleibt die Zeile eine Zeile: Bild links, Name und Merkmale in der Mitte, Wert rechts, darunter eine
  Reihe für Einstand und Handlungen.** Die Kachel je Posten macht aus zwanzig Zeilen zwanzig Kästen.

### 5. Die Karten selbst

- **Das Bild einer Karte oder eines Produkts ist in Listen mindestens 56 px breit im Verhältnis 5 zu 7, unabhängig
  von der Dichte (fester Wert, keine Einheiten).** Sammler
  erkennen ihre Karten am Bild, nicht am Namen; 40 px reichen dafür nicht.
- **Ohne Bild steht eine ruhige Fläche in derselben Form, ohne großes Symbol.** Die Lücke soll die Zeile nicht lauter
  machen als ein Bild.
- **Wo eine Seite einen einzelnen Gegenstand zeigt (Hinzufügen, Prüfen, Detail), ist das Bild das größte Element neben
  dem Formular.** Dort geht es um genau diese Karte.

### 6. Dichte und Abstände

Alle Abstände bleiben Vielfache der Einheit `--spacing` (4 px bei Dichte `normal`, 3,6 px bei `compact`); die Dichte
bleibt damit Sache des Themes. Neu ist der Wechsel zwischen eng und weit:

| Ebene | Abstand |
| --- | --- |
| Kennung zur Hauptzahl oder zum Titel | 1 Einheit (4 px) |
| Seitenkopf zum ersten Abschnitt | 10 Einheiten (40 px) |
| Abschnitt zu Abschnitt | 14 Einheiten (56 px), bisher 8 |
| Abschnittstitel zu seinem Inhalt | 3 Einheiten (12 px) |
| Zeile innen, oben und unten | 3 bis 4 Einheiten (12 bis 16 px) |
| Name zu Merkmalen in einer Zeile | 0,5 Einheiten (2 px) |
| Karte innen | 5 Einheiten (20 px) |

- **Zusammengehöriges steht eng, Getrenntes weit.** Heute liegt zwischen allem ungefähr derselbe Abstand; der Wechsel
  ersetzt die Rahmen, die bisher gruppiert haben.
- **Der Inhalt bleibt höchstens 1024 px breit und linksbündig; Listen nutzen die Breite, Text nicht.** Zahlenkolonnen
  brauchen den Platz, Sätze nicht.
- **Filter und Werkzeuge einer Liste stehen ab 768 px in einer Zeile über der Liste, nicht in einem Block davor; am
  Handy bleibt der eingeklappte Filter mit Zusammenfassung der aktiven Filter und 44-px-Zielen.** Die erste
  Karte soll ohne Scrollen zu sehen sein.

### 7. Symbole

- **Ein Symbol steht nur dort, wo es selbst das Bedienelement ist: Symbolknopf mit `aria-label`, Menüpunkt, Pfeil
  einer Zeile, Zeichen an einem Formularfeld.** Dann spart es Platz; neben einem Wort wiederholt es nur das Wort.
- **Knöpfe mit Text tragen kein Symbol. Ausnahme: „Hinzufügen“ mit dem Plus.** Das Plus ist das Zeichen der
  Hauptaktion in der Menüleiste und soll überall wiederzuerkennen sein.
- **Kein Symbol vor Überschriften, kein Symbol im getönten Quadrat, kein Symbol im Leerzustand.** Das sind die drei
  häufigsten Muster generierter Oberflächen.
- **Symbolknöpfe in Zeilen sind ohne Rahmen und Grau, bis man sie berührt oder überfährt.** Fünf Knöpfe je Zeile
  dürfen zusammen nicht lauter sein als Name und Wert.

### 8. Hinweise

- **Ein Hinweis, der nur erklärt, ist eine Textzeile in Grau auf dem Grund, ohne Fläche und ohne Symbol.** Er steht
  dauerhaft da und darf nicht mit dem Inhalt um den Blick streiten.
- **Eine getönte Fläche (`accent`) gibt es nur, wenn etwas zu tun ist oder gerade etwas geschehen ist.** Dann ist die
  Fläche ein Signal und kein Hintergrundrauschen.
- **Auf Listen stehen die Erläuterungen zur Summe (Datenstand, Kaufpreis-Ersatz, Stücke ohne Wert) als Fußnoten unter
  der Liste; am Kopf bleiben Datum und Zusammensetzung.** Der Kopf sagt dasselbe in Kurzform, und die erste Zeile der
  Liste bleibt am Handy ohne Scrollen zu sehen.
- **Fehler bleiben, wie sie sind: Karminrot, mit Text, was zu tun ist.** Das ist geregelt und funktioniert.

### 9. Leerzustände

- **Ein Leerzustand steht dort, wo sonst der Inhalt stünde, linksbündig und ohne Kasten: ein Satz in `text-body`, was
  hier erscheinen wird, und die eine Handlung, die es füllt.** Er soll zeigen, wie die Seite gedacht ist, nicht dass
  etwas fehlt.
- **Der Knopf im Leerzustand ist nur dann in Pflaume, wenn er die Hauptaktion der Ansicht ist.** Sonst stünden zwei
  Hauptaktionen auf einer Seite.
- **Eine Lücke innerhalb einer Ansicht (keine Gewinner in diesem Monat) ist ein Satz in Grau an ihrer Stelle.** Ein
  Kasten für „nichts“ wiegt mehr als der Inhalt daneben.
- **Eine leere Seite zeigt nichts, was vom fehlenden Inhalt abhängt.** Verwaltung für Ordner ohne Posten und Einstiege
  ins Leere lenken von dem einen Schritt ab, der jetzt hilft.
- **Es gibt eine Form für alle Leerzustände und einen eigenen Zustand für unbekannte Adressen, mit Rahmen der App und
  Rückweg.** Heute gibt es drei Formen und eine nackte „404“.

### 10. Farbe

- **Pflaume trägt nur: die eine Hauptaktion je Ansicht, den aktiven Menüpunkt, den Fokus und den Marktanteil in Balken
  und Diagramm.** So steht es in der DESIGN.md; in Listen mit einer Handlung je Zeile ist diese Handlung deshalb ein
  umrandeter oder stiller Knopf.
- **Nebentext in Grau steht auf dem Grund oder auf `muted`, nicht auf Karten.** Nur diese beiden Paare prüft der
  Kontrast-Vertrag. Die Zusage WCAG AA gilt für die mitgelieferten Themes; eigene Themes dürfen trotz Warnung
  gespeichert werden.
- **Keine Deckkraft unter 100 % für lesbaren Text.** Ein ausgeschaltetes Spiel kennzeichnet das vorhandene Abzeichen,
  nicht eine blasse Zeile (sonst rund 3,2:1 in `calm` und `album`).

### 11. Projektseite

- **Dieselbe Skala und dieselben Regeln gelten für die Projektseite.** App und Seite sollen als eines erkennbar sein.
- **Die Startseite beginnt wie das Titelblatt eines Bestandsbuchs: links die Überschrift in `text-figure` mit dem
  einen Einstieg, rechts die Spiele als Zeilen mit Linien.** Die Seite nennt keine Geldbeträge (bestehende Regel der
  Projektseite), also ist dort die Überschrift die Hauptsache und die Liste ihr Beleg.
- **Die Aufnahme der App steht in voller Breite unter den Funktionen, mit ausgeblendeten Werten wie bisher.** Als
  kleines Bild neben der Überschrift war darin nichts zu lesen.
- **Was die App kann, steht als Liste mit Linien, nicht als Raster gleicher Karten.** Die Spiele-Liste der Seite macht
  es schon richtig.
- **Abschnitte haben eine Überschrift und keine nummerierte Vorzeile.** Die Nummer ordnet nichts, was die Reihenfolge
  nicht schon ordnet.

## Verboten

Konkrete Muster aus dem Audit; nach der Freigabe stehen sie in der DESIGN.md.

1. Raster aus gleich großen Kacheln mit Titel und Zahl oder Titel und Text (Spiele, Ordner, Einstiege, Funktionen der
   Projektseite).
2. Symbol im getönten Quadrat oder Kreis vor einem Titel.
3. Symbol in einem Knopf mit Text (außer dem Plus bei „Hinzufügen“), Symbol vor einer Überschrift.
4. Karte um eine einzelne Zahl, um eine Zeile einer Liste oder um eine ganze Tabelle.
5. Karte in einer Karte.
6. Gestrichelter Kasten mit zentriertem Symbol, Titel, Text und Knopf als Leerzustand.
7. Mehr als ein Knopf in Pflaume je Ansicht.
8. Vier gleich gewichtete Kennzahlen im Raster unter einer großen Zahl.
9. Getönte Hinweisfläche als Dauerzustand.
10. Freie Schriftgrößen, Schrift unter 12 px, Gewicht 500 außerhalb von Knöpfen und Menüpunkten.
11. Derselbe Text in jeder Zeile oder Kachel („im Bestand: 0“, Legenden, „… einschalten“); er steht einmal, im Kopf
    der Spalte oder des Abschnitts. Ausnahme: am Handy, wo es keine Spaltenköpfe gibt, und für Screenreader steht die
    Beschriftung je Wert (Zusammensetzung je Spiel und Ordner).
12. Nummerierte Vorzeilen über Abschnitten („01 / …“) und Vorzeilen in Großbuchstaben.
13. Farbige Randstreifen an einer Seite einer Fläche, Verläufe, Schatten über `shadow-xs`, Unschärfe als Schmuck.
14. Rot und Grün für Wertänderungen.

## Was der Prototyp zeigt

Drei Ansichten sind nach diesen Regeln umgebaut, alle anderen sehen aus wie zuvor; dazwischen wirkt die App bis zum
Bau uneinheitlich.

| Ansicht | Regeln im Bild |
| --- | --- |
| Übersicht | Hauptzahl frei auf dem Grund (1), Nebenzahlen als Reihe und schmaler Balken (3), Spiele, Ordner, Verkäufe und Preis-Hinweise als Zeilen mit denselben Zahlen wie bisher (4), stille Hinweise auch zum Datenstand (8), weite Abschnitte (6) |
| Bestandsliste (Karten, Produkte) | Summe der Liste als Hauptzahl (1), Zeilen statt Tabellenkarte und Kacheln (4), größeres Bild (5), Name und Richtwert in `text-body` (2, 3), Richtwert als rechte Kolonne, Wertquelle nur bei Abweichung (3), Verlauf in der Zeile, Erläuterungen als Fußnoten unter der Liste (8) |
| Startseite der Projektseite | Titelblatt mit Spiele-Liste (11), Funktionen als Zeilen, Aufnahme in voller Breite, keine nummerierten Vorzeilen |

Die Klassen der Skala stehen für den Prototyp schon in `src/app/globals.css`, die Abschnittstitel aller Seiten nutzen
`text-section`. Noch nicht im Prototyp und Sache des Baus: der Abgleich der Skala mit der DESIGN.md, die neue Form der
Leerzustände, der Filter in einer Zeile, „Produkt öffnen“ bei den Handlungen, die Aufnahmen der Projektseite mit der
neuen Übersicht und alle übrigen Seiten.
