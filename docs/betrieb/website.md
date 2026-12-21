# Projektseite

Die Projektseite ist ein eigenes statisches Paket mit Astro 7 in `site/`. Sie enthält Deutsch und Englisch unter
`/de/` und `/en/`. Die App, ihr Image und ihr Lockfile bleiben davon getrennt. Es gibt keine Sitzung, Datenbank,
Formulare, Cookies oder Analyse auf der Projektseite. `compressHTML: true` erhält die HTML-Leerzeichenbehandlung
aus Astro 6, damit Abstände zwischen Inline-Elementen beim Upgrade gleich bleiben.

## Bauen und prüfen

Node.js 24 und die pnpm-Version aus `site/package.json` verwenden:

```sh
pnpm --dir site install --frozen-lockfile
pnpm --dir site build
pnpm --dir site check
pnpm --dir site test
pnpm --dir site preview
```

Der Bau führt den Text-Lint aus, erzeugt CSS-Tokens aus `modules/themes/calm/theme.json`, kopiert das Blätter-Logo
und liest die Hinweise aus den Quellen-Modulen. Schriften werden lokal ausgeliefert. Die sechs Schriftrollen aus DESIGN.md und `src/app/globals.css` stehen als eigene Kopie in `site.css`; `site/tests/design-system.test.ts` gleicht Größe, Zeilenhöhe, Gewicht und Laufweite ab. Unterseiten nutzen 28 px für den Titel und 20 px für Abschnitte, die Startseite die fließende Hauptstufe. Text bleibt höchstens 65 Zeichen breit. Die Rechtsseiten sind
Content-Collection-Einträge mit geprüftem Frontmatter; ihr Inhalt wird wie in der App als reiner Text mit erhaltenen
Zeilenumbrüchen angezeigt, ohne Markdown-Listen oder HTML auszuwerten; ein Fork setzt dort vor der Veröffentlichung eigene Angaben ein.

Nach Installation der App-Abhängigkeiten prüft `pnpm exec tsx scripts/site-check.ts` die gebaute Seite mit axe,
internen Links, Sprachverweisen, Sitemap und Überlauf bei 360 und 1280 Pixeln in hell und dunkel.
Der Befehl startet und beendet seinen eigenen Vorschau-Server. Die externen Links werden dabei nicht abgerufen.
`SITE_PROOF_DIR` legt optional einen Ausgabeordner für 24 Aufnahmen der Landingpage und Rechtsseiten fest.

Die Vorschau-Aufrufe setzen `--ignore-lock`, damit Astro 7 auch in Agent-Sessions im Vordergrund läuft.
So können die Prüfskripte ihren eigenen Server unabhängig starten und vollständig beenden.

## Inhalte und Grenzen

Landingpage-Texte stehen in `site/src/content/de.json` und `en.json`, Rechtsseiten in `site/src/content/legal/`.
Der Text-Lint prüft Wortlisten, Ausrufezeichen, Satzlängen, Metadaten und Sprachpaare.
Ausnahmen brauchen Datei, Wort und Begründung in `site/lint/allow.ts`.
Über 30 Wörter im Satz ergeben eine Warnung, über 40 einen Fehler.

`SITE_SOURCE_URL` bleibt leer, bis das öffentliche Repository verfügbar ist. Leer zeigt die Seite „Quellcode folgt“.
`SITE_APP_SIGNUP` ist für einen späteren Schritt reserviert und erzeugt in dieser Phase keinen Link.
Es gibt keine Preise, Kartenbilder, Spiel-Logos oder öffentlichen Set-Seiten. Wissensartikel und Spiel-Einstiege sind vorhanden.

Die Produktaufnahmen erzeugt `pnpm exec tsx scripts/site-screens.ts` nach einem App-Bau auf frischen E2E-Daten.
Das Skript blockiert externe Anfragen und Katalogbilder und verdeckt Geldbeträge. Es verwendet keine echten Konten.
Die acht Dateien in `site/public/screens/` sind Seitenbestandteile, keine Prüfnachweise.

## Auslieferung

Die private CI baut und prüft die Seite erst nach erfolgreicher App-Prüfung. Nur ein Push auf den Hauptbranch kann
die Auslieferung starten. Ohne hinterlegten Zugang endet der Schritt ohne Upload.
Die Auslieferung stellt eine neue Fassung bereit, prüft Dateizahl, Sprachseiten und Sitemap und aktiviert sie erst danach.
Drei Fassungen bleiben erhalten. Servereinrichtung, Kopfzeilen und Rückweg: Betriebsinterna.

Eine lokale Probe ohne Netz ist möglich:

```sh
scripts/site-upload.sh --local site/dist ./site/.data/rehearsal 20261125T000001Z-abcdef0
python3 scripts/site-deliver.py rollback ./site/.data/rehearsal 20261125T000001Z-abcdef0
```

Der Probeordner gehört allein dem Test. Eine Fassung wird nie überschrieben.

## Wissensartikel und Spiel-Einstiege

Die Wissensübersicht liegt unter `/de/wissen/` und `/en/guides/`. Spiel-Einstiege liegen unter
`/<sprache>/<spiel>/`, beispielsweise `/de/pokemon/`. Vor der Datenfreigabe enthalten diese Seiten keine
Set-Listen. Die Landingpage verlinkt die Einstiege; Artikel und passende Spiel-Einstiege verweisen aufeinander.

Alle Texte stehen in `site/src/content/wissen/<de|en>/<slug>.md`. Beide Sprachfassungen verwenden denselben
`key` und `kind`, aber sprachgerechte Slugs. Die englische Adresse verwendet `guides` und einen englischen Slug.
`kind: article` erzeugt eine Artikelseite, `kind: game` einen Spiel-Einstieg. Beim Einstieg entspricht der Slug
der Spielkennung und `spiele` enthält genau diese Kennung. Die Sammlung verwendet Sprache und Dateiname
als interne Kennung, damit gleiche Slugs die Übersetzung nicht überschreiben.

Frontmatter kann YAML oder JSON enthalten. Beispiel (JSON ist auch gültiges YAML):

```markdown
---
{
  "title": "Kartenzustand einschätzen",
  "description": "Zustand beschreiben und die Plattformskalen unterscheiden.",
  "lang": "de",
  "kind": "article",
  "slug": "kartenzustand",
  "key": "kartenzustand",
  "stand": "2026-11-25",
  "pruefenBis": "2027-11-25",
  "spiele": ["pokemon", "magic"],
  "quellen": [{
    "title": "Cardmarket: Card Condition",
    "url": "https://help.cardmarket.com/en/CardCondition",
    "primaer": true
  }]
}
---

## Zustand beschreiben

Hier beginnt der Text.
```

`title` ist nicht leer und höchstens 60 Zeichen lang, `description` höchstens 155. Beide Daten sind echte
Kalendertage; `pruefenBis` liegt zwölf Monate nach `stand`. `spiele` verwendet ausschließlich die neun
Modulkennungen. Jede Quellenangabe enthält Titel, HTTPS-Adresse und die redaktionelle Kennzeichnung
`primaer`; mindestens eine muss eine Primärquelle sein. Die Kennzeichnung ersetzt keine Quellenprüfung.

Vor dem Schreiben offizielle Regeln, Herstellerinformationen oder die Hilfe der genannten Plattform lesen.
Aussagen über Packbinder zusätzlich mit Spielmanifest, Lader und Nachweisen abgleichen. Der Umfang der App
ist vom Umfang eines öffentlichen Katalogpakets zu unterscheiden. Keine Preise, Kaufempfehlungen, Logos
oder Kartenbilder einfügen. Spielnamen werden nur nennend verwendet. Nur ihre feste Markenschreibweise
`Yu-Gi-Oh!` und `Cardfight!! Vanguard` ist von der Ausrufezeichenprüfung ausgenommen.

Der Bau prüft Schema, Text-Lint und Sprachpaare. Die Seiten zeigen Stand, Prüfdatum, Quellen, Textlizenz
CC BY-NC 4.0 und die Rechtehinweise aus den Quellen-Modulen. `Article` und `BreadcrumbList` stehen in
JSON-LD. Die Sitemap und `hreflang` werden für jedes Sprachpaar erzeugt, ohne erfundenes `lastmod`.

Nach dem Bau prüfen die Site-Tests Metadaten, Sprachpaare, Links zwischen Artikeln und Einstiegen sowie
Wortumfang (200–800 Wörter je Einstieg), doppelte Absätze und Vollständigkeit der ersten Welle. Die Browserprobe für alle Sitemap-Seiten läuft nach
Installation der App-Abhängigkeiten mit:

```sh
pnpm exec tsx site/scripts/check.ts
```

Sie prüft jede Seite bei 360 und 1280 Pixeln, hell und dunkel, mit axe, internen Links, reziprokem `hreflang`
und Überlaufkontrolle. Sie startet und beendet ihren eigenen Vorschau-Server. Externe Quellen werden dabei
nicht abgerufen. `SITE_PROOF_DIR` schreibt Aufnahmen der beiden Wissensindizes sowie je eines Artikels und
Spiel-Einstiegs und des gemeinsamen Bestandsartikels in beiden Sprachen; das Ergebnis sind 32 Aufnahmen für den visuellen PR-Nachweis.

Bei einer Überarbeitung Quellen erneut lesen, Änderungen in beiden Sprachen übernehmen und `stand` sowie
`pruefenBis` nachziehen. Ein abgelaufenes Prüfdatum ist ein redaktioneller Prüfauftrag, kein Grund, den
Text automatisch zu löschen oder das Datum ohne Prüfung weiterzusetzen. Eine monatliche
Routine außerhalb dieses Repos liest die Artikel auf `main`. Läuft `pruefenBis` in den nächsten 35 Tagen ab oder ist
es überschritten, legt sie genau einen Prüfauftrag für alle fälligen Artikel an; ist nichts fällig, passiert nichts.

Quellenmatrix, Stichproben und Abnahme: Wissen Phase 3.

Die Einstiege enthalten ausschließlich spielspezifische Absätze. Der gemeinsame Arbeitsweg steht einmal unter
`/de/wissen/bestand-pruefen/` bzw. `/en/guides/checking-your-collection/`. Ein Text über Varianten beschreibt
den Umfang in Packbinder; der Titel behauptet keine vollständige Anleitung für alle historischen Drucke.

## Registrierungslink zum Start

`SITE_APP_SIGNUP=on` beim Site-Bau (in der privaten CI als Repository-Variable `SITE_APP_SIGNUP`) zeigt auf der Startseite den sprachabhängigen Link zur
Registrierung auf app.packbinder.com. Ohne diesen Wert bleibt er aus (bis 21.12.2026).
Der App-Fuß verlinkt über „Über Packbinder“ auf die Projektseite. Der Site-Schalter öffnet
die Registrierung selbst nicht; dafür gelten die Instanz-Einstellungen in der Verwaltung.

Der Site-Bau kopiert den vollständigen Herkunfts- und Lizenztext aus `catalog/LICENSE-DATA.md`
nach `/catalog/LICENSE-DATA.md`. Die Fußzeile und der Lizenzverweis auf der Startseite verlinken
dorthin; CC BY-NC gilt nur für eigene Felder und die Zusammenstellung.
