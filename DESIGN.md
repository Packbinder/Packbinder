---
version: alpha
name: Packbinder
description: Offene, selbst hostbare Sammler-App für Trading Card Games. Marke und Standard-Theme „Ruhig“ (calm), hell und dunkel.
---

# Packbinder · DESIGN.md

Format: [DESIGN.md](https://github.com/google-labs-code/design.md) (Version `alpha`). Die Tokens in den
YAML-Blöcken sind verbindlich, der Text erklärt, wie sie anzuwenden sind.

**Quelle der Werte:** `modules/themes/calm/theme.json` (Theme-Vertrag `src/core/themes/format.ts`, Doku
[Oberfläche](docs/architektur/oberflaeche.md)). Das Format kann nicht auf eine andere Datei verweisen, deshalb stehen
die Werte hier noch einmal. `tests/contract/design-md.test.ts` gleicht Farben, Rundung, Abstand und Schrift mit
`calm` ab. Die sechs Schriftrollen stammen aus der freigegebenen Richtung und werden gegen `src/app/globals.css` geprüft; die Projektseite hält dieselbe Staffel als geprüfte Kopie. Wer einen dieser Werte ändert, ändert die jeweilige Kopie im selben Commit, sonst wird der Test rot.

## Overview

Packbinder hält Einzelkarten und Sealed mehrerer Spiele in einer Sammlung und zeigt einen Richtwert. Die App ist
offen (AGPL), selbst hostbar und nicht kommerziell: keine Bezahlschranke, kein Abo, keine Werbung. Sie **bewertet, sie
empfiehlt nicht**. Sie sagt, was eine Sammlung ungefähr wert ist, nicht, was man kaufen oder verkaufen soll.

Die Oberfläche ist **ruhig, aber nicht grau**: neutraler, fast weißer Grund, tintenschwarzer Text, eine einzige
Markenfarbe (Pflaume) für die wichtigste Handlung und den Fokus. Zahlen und Bestand stehen im Vordergrund, nicht die
Dekoration. Für Sammler, die halten, nicht für Händler: kein Börsen-Look, keine roten und grünen Kurspfeile als
Stimmungsmacher, höchstens fünf Menüpunkte (Navigation siehe Layout).

Das Logo ist Richtung A „Blätter“ (Entscheid Oliver, 23.10.2026): drei versetzte Binderblätter, das vordere in Pflaume
mit Lochung, daneben die Wortmarke „Packbinder“ in Inter. Dateien und Erzeuger: [docs/design/logo/](docs/design/logo/README.md).

## Colors

Grund, Flächen und Linien sind neutrales Grau ohne Farbstich, damit Kartenbilder und Spielfarben nicht mit der App
konkurrieren. Farbe trägt nur **Pflaume** (`primary`): Hauptaktion je Ansicht („Hinzufügen“), aktiver Menüpunkt,
Fokusrahmen, erste Diagrammreihe und das vordere Blatt im Logo. Helle Fläche dazu ist `accent`.

- **Pflaume (`primary` #5e2d6f, dunkel #cfa3dc):** Markenfarbe. Tief statt grell, bewusst nicht das helle Violett
  vieler generierter Oberflächen.
- **Tinte (`foreground` #171717, dunkel #ededed):** Text und die Wortmarke.
- **Papierweiß (`background` #fafafa, `card` #ffffff; dunkel #121212, #1a1a1a):** Grund und Karten.
- **Grau (`muted-foreground` #5c5c5c, `border` #8a8a8a):** Nebentext, Linien und die hinteren Blätter im Logo.
- **Karminrot (`destructive` #b42318, dunkel #f2877b):** nur für Löschen und Fehler, nie als Wertangabe.
- **Diagramme (`chart-1` … `chart-5`):** Pflaume, Ocker, Blau, Rost, Grün; unterscheidbar auch ohne Farbsehen durch
  Reihenfolge und Beschriftung.

Dunkle Werte stehen mit dem Präfix `dark-`, weil das Format keine Modi kennt; sie entsprechen `modes.dark` in
`theme.json`. Gewählte eigene Themes eines Kontos ändern diese Werte für dieses Konto, nie das Logo.

```yaml
colors:
  background: "#fafafa"
  foreground: "#171717"
  card: "#ffffff"
  card-foreground: "#171717"
  popover: "#ffffff"
  popover-foreground: "#171717"
  primary: "#5e2d6f"
  primary-foreground: "#ffffff"
  secondary: "#f0f0f0"
  secondary-foreground: "#171717"
  muted: "#f2f2f2"
  muted-foreground: "#5c5c5c"
  accent: "#f1e6f4"
  accent-foreground: "#45204f"
  destructive: "#b42318"
  destructive-foreground: "#ffffff"
  border: "#8a8a8a"
  input: "#8a8a8a"
  ring: "#5e2d6f"
  chart-1: "#5e2d6f"
  chart-2: "#8f6418"
  chart-3: "#3d63a6"
  chart-4: "#a1452d"
  chart-5: "#2f7a5a"
  sidebar: "#f4f4f4"
  sidebar-foreground: "#171717"
  sidebar-primary: "#5e2d6f"
  sidebar-primary-foreground: "#ffffff"
  sidebar-accent: "#f1e6f4"
  sidebar-accent-foreground: "#45204f"
  sidebar-border: "#8a8a8a"
  sidebar-ring: "#5e2d6f"
  dark-background: "#121212"
  dark-foreground: "#ededed"
  dark-card: "#1a1a1a"
  dark-card-foreground: "#ededed"
  dark-popover: "#1a1a1a"
  dark-popover-foreground: "#ededed"
  dark-primary: "#cfa3dc"
  dark-primary-foreground: "#2a1031"
  dark-secondary: "#242424"
  dark-secondary-foreground: "#ededed"
  dark-muted: "#1e1e1e"
  dark-muted-foreground: "#a3a3a3"
  dark-accent: "#34233b"
  dark-accent-foreground: "#ecd6f3"
  dark-destructive: "#f2877b"
  dark-destructive-foreground: "#2b0703"
  dark-border: "#6b6b6b"
  dark-input: "#6b6b6b"
  dark-ring: "#cfa3dc"
  dark-chart-1: "#cfa3dc"
  dark-chart-2: "#d9ad62"
  dark-chart-3: "#8fb0ea"
  dark-chart-4: "#e8977a"
  dark-chart-5: "#7cc4a0"
  dark-sidebar: "#161616"
  dark-sidebar-foreground: "#ededed"
  dark-sidebar-primary: "#cfa3dc"
  dark-sidebar-primary-foreground: "#2a1031"
  dark-sidebar-accent: "#34233b"
  dark-sidebar-accent-foreground: "#ecd6f3"
  dark-sidebar-border: "#6b6b6b"
  dark-sidebar-ring: "#cfa3dc"
```

## Typography

Eine Schrift: **Inter** (variabel, OFL), lokal aus `@fontsource-variable/inter`, nie zur Laufzeit geladen
(`src/app/fonts.ts`, Theme-Feld `font: inter`). Das mitgelieferte Theme `album` nutzt Atkinson Hyperlegible (OFL);
andere Schriften gibt es nicht. Die Wortmarke ist Inter Semibold als Pfade, damit sie ohne Schrift funktioniert.

Arbeitsgröße ist `text-body` (16 px). Die sechs Stufen gelten in beiden Dichten und Schriften.
Regular (400) und Semibold (600); Medium (500) nur für Knöpfe und Menüpunkte. Beträge tragen Tabellenziffern.

```yaml
typography:
  figure:
    fontFamily: Inter
    fontSize: clamp(2.5rem, 1.25rem + 5.2vw, 4.5rem)
    fontWeight: 600
    lineHeight: 1
    letterSpacing: -0.035em
  title:
    fontFamily: Inter
    fontSize: 1.75rem
    fontWeight: 600
    lineHeight: 2.125rem
    letterSpacing: -0.02em
  section:
    fontFamily: Inter
    fontSize: 1.25rem
    fontWeight: 600
    lineHeight: 1.75rem
    letterSpacing: -0.01em
  body:
    fontFamily: Inter
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.5rem
    letterSpacing: 0
  small:
    fontFamily: Inter
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.25rem
    letterSpacing: 0
  note:
    fontFamily: Inter
    fontSize: 0.75rem
    fontWeight: 400
    lineHeight: 1rem
    letterSpacing: 0
  wordmark:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 600
    letterSpacing: -0.01em
```

## Layout

Raster aus 4 px (`--spacing` = `0.25rem` bei Dichte `normal`, `0.225rem` bei `compact`); alle Abstände sind Vielfache
davon. Inhalt am Handy mit 16 px Rand, ab 768 px mit 32 px Rand und höchstens 1024 px breit. Karten 20 px innen,
Abschnitte 40–56 px voneinander. Hinzufügen muss am Handy mit einer Hand gehen.

**Navigation (Entscheid Oliver 23.10.2026):**

- **Menüpunkte:** Übersicht, Bestand, Hinzufügen, Katalog (folgt), Prüfen; höchstens fünf. Prüfen erscheint nur, wenn es für
  das Konto etwas zu prüfen gibt, mit der Zahl als kleines Abzeichen. Einstellungen sind kein Menüpunkt, sondern ein
  Zahnrad oben rechts.
- **Desktop (ab 768 px):** obere Leiste, 64 px hoch, Fläche `sidebar`, Linie `sidebar-border` mit 40 %; Logo links, die
  Punkte daneben (aktiv `sidebar-accent`, Hinzufügen als Plus mit Text in `sidebar-primary`), rechts Suchfeld und Zahnrad.
  Zwischen 768 und 1024 px fallen Wortmarke und Symbole der Punkte weg, Hinzufügen behält das Plus.
- **Niedrige Bildschirme (bis 480 px hoch):** Kopfzeile und Speichern kleben nicht, die Leiste unten ist 44 px hoch und
  zeigt nur Symbole; ihre Beschriftung bleibt für Screenreader.
- **Handy:** Kopfzeile mit Logo, Lupe und Zahnrad; Leiste unten (64 px) mit Hinzufügen als rundem Plus in der Mitte (nur
  das Symbol, beschriftet „Hinzufügen“); die Punkte davor und danach teilen sich je eine Hälfte, damit das Plus bei vier
  und fünf Punkten an derselben Stelle bleibt.
- **Tabs** (Einstellungen): Leiste über dem Inhalt mit Unterstrich in `primary` für den aktiven Tab; am Handy waagerecht
  wischbar, der aktive Tab wird ins Bild gescrollt. **Unter-Tabs** (Verwaltung): Segmente auf `muted`, aktiv auf `card`,
  wie die Reiter unter Hinzufügen. Beide sind Navigation mit `aria-current` und eigener Adresse je Tab.
- **Sprache:** angemeldet keine Sprachwahl im Kopf (Einstellungen → Konto); auf Seiten ohne Anmeldung ein kleiner
  Umschalter im Fuß.

```yaml
spacing:
  base: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  card-padding: 20px
  gutter-mobile: 16px
  gutter-desktop: 32px
  topbar-height: 64px
  content-max: 1024px
```

## Elevation & Depth

Flach. Ebenen entstehen durch Fläche (`background` → `card`) und feine Linien (`border` mit 40 % Deckkraft), nicht
durch Schatten. Erlaubt ist nur der kleinste Schatten (`shadow-xs`) an Karten und Hauptknöpfen. Kopfzeile und
Menüleiste am Handy liegen mit 95 % Grund und Unschärfe über dem Inhalt.

## Shapes

Weich, nicht rund: `--radius` 10 px aus `theme.json`; daraus `sm` 6 px, `md` 8 px (Knöpfe, Eingabefelder,
Menüpunkte), `lg` 10 px, `xl` 14 px (Karten). Kreise nur für Symbole in der Menüleiste und den Hinzufügen-Knopf am
Handy. Die Blätter im Logo haben 4–5 von 48 Einheiten Rundung und folgen damit derselben Formensprache.

```yaml
rounded:
  sm: 6px
  md: 8px
  lg: 10px
  xl: 14px
  full: 9999px
```

## Components

Bausteine liegen unter `src/components/ui/` (shadcn/ui-Stil, nur Tokens) und `src/components/app/`, Übersicht in der
[Oberfläche](docs/architektur/oberflaeche.md#bausteine). Neue Ansichten setzen sich daraus zusammen; keine zweite Formensprache. Feste Farbwerte und Tailwind-Paletten sind in `src/app` und
`src/components` verboten (Gate `ui-tokens`).

```yaml
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
    height: 40px
    padding: 16px
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.secondary-foreground}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
    height: 40px
    padding: 16px
  button-destructive:
    backgroundColor: "{colors.destructive}"
    textColor: "{colors.destructive-foreground}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
    height: 40px
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.card-foreground}"
    rounded: "{rounded.xl}"
    padding: 20px
  input:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: 40px
  nav-item-active:
    backgroundColor: "{colors.sidebar-accent}"
    textColor: "{colors.sidebar-accent-foreground}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
  nav-item-add:
    backgroundColor: "{colors.sidebar-primary}"
    textColor: "{colors.sidebar-primary-foreground}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
  hint-muted:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.muted-foreground}"
    typography: "{typography.body}"
  button-primary-dark:
    backgroundColor: "{colors.dark-primary}"
    textColor: "{colors.dark-primary-foreground}"
  card-dark:
    backgroundColor: "{colors.dark-card}"
    textColor: "{colors.dark-card-foreground}"
  nav-item-active-dark:
    backgroundColor: "{colors.dark-sidebar-accent}"
    textColor: "{colors.dark-sidebar-accent-foreground}"
```

Zustände: Hover dunkelt den Grund um 10 % ab (`bg-primary/90`), deaktiviert ist 50 % Deckkraft, Fokus siehe
Barrierefreiheit. Leer, Laden und Fehler haben je einen eigenen Zustand (`states.tsx`, `collection-states.tsx`, `form-alert.tsx`);
ein fehlender Preis erscheint als „kein Wert“, nie als 0 €.

## Logo

Richtung A „Blätter“ in Pflaume, Dateien unter [docs/design/logo/a-blaetter/](docs/design/logo/a-blaetter/):
`logo-*` (Bildzeichen und Wortmarke), `zeichen-*` (Bildzeichen), `wortmarke-*`, `favicon*`; je `hell`, `dunkel`
und `einfarbig` (`currentColor`). `favicon.svg` folgt dem Gerät (hell/dunkel). Erzeugt aus `calm` mit
`uv run docs/design/logo/erzeugen.py`; Farben im Logo sind ausschließlich `primary`, `muted-foreground`, `border`
und `foreground` des jeweiligen Modus.

**In der App:** `BrandMark` (`src/components/app/brand.tsx`) zeichnet dieselben Pfade inline und geht mit jedem Theme
mit: hintere Blätter `currentColor` mit 35/60 % Deckkraft (wie die einfarbige Fassung), vorderes Blatt `primary`
bzw. in der oberen Leiste `sidebar-primary`, Wortmarke als Text in Inter (`--font-inter`, auch bei Theme-Schrift
Atkinson). Favicon und Apple-Icon sind Next-Dateikonventionen unter `src/app/`: `icon.svg` (Favicon-Fassung,
Farben von `calm`, folgt hell/dunkel des Geräts), `favicon.ico` (16 und 32 px) und `apple-icon.png` (180 px,
deckender Grund). Sie folgen nicht dem gewählten Theme. Kein Web-Manifest.

- **Schutzraum:** rundum mindestens ein Viertel der Höhe des Bildzeichens (12 von 48 Einheiten), so groß wie der
  Abstand zwischen Bildzeichen und Wortmarke.
- **Mindestgröße:** Logo mit Wortmarke ab 20 px Höhe, Bildzeichen mit drei Blättern ab 24 px. Darunter (16–23 px) die
  Favicon-Fassung mit zwei Blättern ohne Lochung.
- **Fassung nach Grund:** `hell` auf `background`/`card` hell, `dunkel` auf dunklen Gründen, `einfarbig` für eine
  Farbe (Druck, Prägung, fremde Flächen). Auf Fotos oder Kartenbildern nur auf einer ruhigen Fläche.
- **Falsch:** verzerren, drehen, Schatten, Verlauf oder Kontur ergänzen; andere Farben als die Tokens; die Wortmarke in
  einer anderen Schrift nachsetzen; Blätter umsortieren; das Logo mit Spiel-Logos, Kartenrückseiten oder Symbolen
  geschützter Marken kombinieren; die helle Fassung auf dunklem Grund.

## Voice & Tone

**Deutsch:** du, kurz, sachlich, freundlich. Keine Ausrufezeichen, keine Werbesprache, keine Anglizismen, wo es ein
gängiges deutsches Wort gibt. Satzanfänge groß, Beschriftungen ohne Punkt.
**English:** you, plain and short, sentence case, no exclamation marks. Gleichwertig zum Deutschen: Jeder Text existiert
in beiden Sprachen (Gate `i18n`).

- **Bewerten, nicht empfehlen:** „Richtwert“ / „Estimated value“, Einstand und Differenz nennen; nie „jetzt
  verkaufen“, „Schnäppchen“ oder Kursprognosen.
- **Ehrlich über Lücken:** fehlender Preis heißt „kein Wert“, mit Datenstand; keine 0 €.
- **Fehler** sagen, was passiert ist und was man tun kann, ohne Schuld („Diese Datei ist kein gültiger
  Packbinder-Export.“).
- Name immer „Packbinder“, nie „PackBinder“ oder „packbinder“ im Text.

## Accessibility

- **Kontrast WCAG AA:** Text 4,5:1, Linien und Bedienelemente 3:1, in hell und dunkel. Geprüft für jedes mitgelieferte
  Theme in `tests/contract/themes.test.ts` (`TEXT_PAIRS`, `UI_PAIRS` in `format.ts`); `calm` besteht alle Paare.
  Eigene Themes unter AA speichern mit Warnung.
- **Fokus:** immer sichtbar per Tastatur (`focus-visible`), Ring 3 px in `ring`, an Knöpfen 2 px Abstand zum Grund;
  nie `outline: none` ohne Ersatz. Link „Zum Inhalt springen“ als erstes Element.
- **Bedienen:** Ziele mindestens 40 px hoch (Knöpfe `h-10`), mit dem Finger 44 px Trefferfläche (`pointer-coarse:`, auch
  ohne größere Optik), Menüleiste am Handy 64 px. Jedes Bedienelement hat eine
  Beschriftung; der Logo-Link trägt `aria-label` („Packbinder, zur Übersicht“), das Bild darin ist dekorativ. Symbole
  ohne Text (Zahnrad, Plus am Handy, Lupe) tragen `aria-label`, das Zahnrad zusätzlich einen Tooltip (`title`).
- **Nie nur Farbe:** Zustände, Diagrammreihen und Fehler haben zusätzlich Text, Form oder Position.
- **Sprache:** `lang` je Seite (`/de/…`, `/en/…`).

## Do's and Don'ts

- Do: Pflaume nur für die eine Hauptaktion je Ansicht, den aktiven Menüpunkt und den Fokus.
- Do: neue Ansichten aus den vorhandenen Bausteinen bauen und nur Tokens verwenden.
- Do: Beträge mit Datenstand zeigen, fehlende Preise als „kein Wert“.
- Don't: Farbwerte im Code, zweite Akzentfarbe, Verläufe, schwere Schatten.
- Don't: offizielle Spiel-Logos, -Schriften, Kartenrahmen oder Kartenrückseiten (Spec §4.3, ADR 0001).
- Don't: mehr als fünf Menüpunkte oder Texte, die zum Kauf oder Verkauf raten.

## Charakter

### Bestandsbuch

Packbinder liest sich wie ein gut gesetztes **Bestandsbuch**: oben steht die eine Zahl, um die es geht, darunter
stehen Zeilen mit feinen Linien, links der Gegenstand mit Bild, rechts sein Wert in einer sauberen Kolonne. So führen
Sammler, Archive und Auktionshäuser ihre Bestände, und es passt zum Versprechen der App: Sie bewertet, sie empfiehlt
nicht. Ein Buch ist ruhig, weil es wenig rahmt und viel ordnet.

Woran man die App danach erkennt: an der großen Wertzahl, die frei auf dem Papier steht, an den Linien statt Kästen
und daran, dass die Karte selbst zu sehen ist.

### Regeln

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

