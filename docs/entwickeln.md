# Entwickeln

Für alle, die am Code arbeiten. Betrieb und Konfiguration stehen in der [README](../README.de.md), Beiträge in
[CONTRIBUTING](../CONTRIBUTING.md). Verbindliche Regeln für Agenten und Architekturgrenzen: [AGENTS.md](../AGENTS.md);
CI, Gates und Pfadlisten: CI und Gates.

## Stand nach Meilensteinen

| Stand | Inhalt | Nachweis |
| --- | --- | --- |
| M1 Fundament | Konfiguration, SQLite mit Migration beim Start, Instanzsperre, Job-Planer, Healthcheck | Bau-Plan |
| M2 Konten | Konten mit Rollen über die Auth-API unter `/api/auth`, Nutzertrennung | Detailplan |
| M3a Katalog | Katalog, Spiel-Modul-Vertrag, Pokémon als erstes Modul | Nachweis |
| M3b | Quellen-Module und gemeinsame Paket-IDs (Teil 1); One Piece, Riftbound, Magic, Lorcana (Teil 2); signiertes Paket, Daten-Repo, Paket im Image (Teil 3) | Teil 1 · Teil 2 · Teil 3a · Teil 3b |
| M4 | Bestand, Ordner und eigene Produkte; Wert und Tagesstand, Produkt-URLs; Register-Aliase; Addon-Vertrag, Export und Wiederherstellen | M4a · M4b · M4c · M4d · Abschluss |
| M5 Oberfläche | Rahmen mit Anmeldung und Sprachen; Übersicht und Bestand; Hinzufügen und Prüfen; Einstellungen, Verwaltung, Addons-Seite; Themes | M5a · M5b1 · M5b2 · M5c1 · M5c2 · M5d |
| TCG-1 | Menü Übersicht, Bestand, Hinzufügen, Prüfen; obere Leiste mit Suche; Einstellungen als Tabs; Katalog-Ansicht | Katalog-Ansicht |
| Preise | Preisdateien je Spiel, Profile, Ausreißer, Ersteinrichtung, USD über TCGCSV | Teil 1 · Teil 4 |
| Umzug, Öffnen, Abgleich | Konto-Import und Preishistorie aus PKMN Studio, Öffnen mit Einstand, Liste „Zu klären“ | Umzug · Preishistorie · Öffnen · Abgleich |
| Ideen | Abstimmung über Ideen in der App | [Ideen](architektur/ideen.md) |
| M6 | Paket-Download (`CATALOG_URL`), Release, README, CONTRIBUTING, Abnahme | Detailplan M6 |

## Einrichten und starten

Node.js 24 und Docker. pnpm ist über `packageManager` festgelegt.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm build:worker
WORKER_DIR="$PWD/.next/standalone/dist/worker" DATA_DIR="$PWD/data" pnpm dev
```

Außerhalb des Images gelten diese Pfade ab dem Arbeitsverzeichnis: `CATALOG_PACKAGE_DIR` = `catalog/package`,
`CATALOG_PUBLIC_KEYS` = `catalog/keys`, `WORKER_DIR` = `dist/worker`, `MIGRATIONS_DIR` = `drizzle`. Ein frischer Checkout
hat kein Katalog-Paket (`catalog/package` ohne `manifest.json`); das ist erlaubt, der Katalog entsteht dann aus den
Quellen.

Standalone-Server nach `pnpm build`: Next.js wechselt das Arbeitsverzeichnis, deshalb beide Pfade ausdrücklich angeben.
`pnpm start` deutet einen ungültigen `PORT` still als `3000`; im Image prüft `docker/start.mjs` ihn vorher.

```sh
DATA_DIR="$PWD/data" MIGRATIONS_DIR="$PWD/drizzle" pnpm start
```

Image lokal bauen und starten: `docker build -t packbinder:dev .`, oder im Checkout `docker compose up -d --build`.

## Prüfen

Vor jedem Commit:

```sh
pnpm lint
pnpm typecheck
pnpm test
```

Alle drei Vitest-Configs schließen `.next/` aus; Speicherproben heißen `*-memory.test.ts`, Größenproben `*-scale.test.ts`
und laufen nur mit ihrer eigenen Config.

- **Spiel-Module:** `pnpm module:check <id>` prüft ein Modul in Stufen und fährt danach seine Tests; neue Module legt
  `pnpm module:new` an ([Katalog](architektur/katalog.md#neues-spiel-modul), Anleitung in [CONTRIBUTING](../CONTRIBUTING.md#game-module)).
- **Links:** `tests/gates/doc-links.test.ts` prüft relative Doku-Ziele und Anker (Prüfer in `tests/helpers/doc-links.ts`, dazu eine Liste der Dokumente, die es geben muss);
  `tests/gates/app-links.test.ts` gleicht App-Seiten, übersetzte Routen, statische Links und Weiterleitungen ab.
  Beide Gates laufen in `pnpm test`.
- **E2E** nach `pnpm build` (Playwright, Chromium und iPhone-Proben mit WebKit, seriell, höchstens 10 Minuten): `pnpm test:e2e`. Browser einmalig mit
  `pnpm exec playwright install chromium webkit`. Der Lauf startet den Standalone-Server auf frischen Daten mit den Testdaten aus
  `scripts/e2e-data.sh` (synthetisches Paket, Testschlüssel, Export). Gegen ein gebautes Image wie in der CI:
  `scripts/e2e-ci.sh packbinder:dev`. Einzelheiten: [Oberfläche](architektur/oberflaeche.md#e2e-m5a-m5b1-m5b2-m5c1-m5c2).
- **Aufnahmen aller Seiten** für Design-Prüfungen nach `pnpm build`, seriell und nicht neben Build oder E2E:
  `DESIGN_CAPTURE_DIR=<ordner außerhalb des Repos> pnpm design:capture [--only <id,…>] [--site] [--density compact]`.
  Startet den Standalone-Server auf frischen E2E-Testdaten (erstes Konto mit Einrichtungscode, Testbestand über das Wiederherstellen,
  gemeinsamer Weg mit `scripts/site-screens.ts` in `scripts/e2e-instance.ts`) und nimmt jede Seite der festen Liste
  `scripts/design-capture-pages.ts` in 1440 × 900 und 390 × 844, hell und dunkel, als ganze Seite ohne Animationen auf; fehlt das
  erwartete Element einer Seite, bricht der Lauf mit ihrem Namen ab. `--site` nimmt zusätzlich die gebaute Projektseite
  (`pnpm --dir site build`) mit allen lokalen Pfaden aus `site/dist/sitemap.xml` auf, `--density compact` die Dichte `compact`.
  Ausgabe `<seite>/<breite>-<modus>[-compact].png` und `index.html` mit allen Bildern je Seite nebeneinander; externe Abrufe und
  Katalogbilder werden abgebrochen. Kein Pixelvergleich, nicht in der CI.
- **Größen- und Speicherproben** seriell, bei Katalogänderungen: `pnpm test:scale`, dann `pnpm test:memory`. Umfang und
  Grenzen: CI und Gates, Messweg: Speicher-Nachweis.
- **Ladezeiten je Seite** mit großen Mengen (rund 135.000 Objekte, 500.000 Preisschlüssel, 50 Konten, ein Konto mit 3.200 Posten,
  synthetisch, nicht in der CI), seriell und nach `pnpm build`: `pnpm exec tsx scripts/load-times.ts seed --dir <ordner>`, dann
  `… pages --dir <ordner> --stats on|off` (Serverzeit je Seite über den gebauten Server, kalt und warm, Median aus 3) und
  `… workers --dir <ordner> --stats on|off` (Tagesstand und Monatsbericht über alle Konten). `--stats off` entfernt `sqlite_stat1`.
  `… parts --dir <ordner>` misst Wert, Kartenwert, Hinweise, Liste und Menü direkt im Prozess und liefert Digests der vollständigen Ergebnisse (`--day JJJJ-MM-TT` fixiert den Stichtag).
  Für CPU-Profile der Teile `node --cpu-prof --import tsx scripts/load-times.ts parts …`; für den HTTP-Server bei `pages`
  `--cpu-prof-dir <profilordner>` ergänzen (Ordner vorher anlegen). Mit `--only` auf Seitennamen einschränken.
  Messung: Ladezeiten, Beschleunigung und Ergebnisvergleich.
- **Standalone-Artefakt:** `pnpm build` lässt danach im Standalone-Baum (= Image) nur die Erlaubt-Liste aus `scripts/prune-standalone.mjs`
  (Laufzeit: Server, `node_modules`, `dist`, `catalog`, `modules`, `drizzle`, `docker`, `messages`, `src`, `LICENSE`); das Tracing von Next.js nimmt
  über die Standardpfade in `config.ts` sonst das ganze Projekt mit. Ein neuer Laufzeit-Ordner gehört auf die Liste.
  `pnpm test:standalone` prüft zuerst, dass nichts außerhalb der Liste liegt und der Baum samt `public/` die Spiegel-Listen einhält
  (`tsx scripts/mirror-check.ts image .next/standalone --public public`: kein Pfad aus `mirror/exclude.txt`, kein Begriff aus `mirror/deny.txt`,
  `node_modules` ausgenommen; nur im öffentlichen Spiegel mit `MIRROR_SOURCE` übersprungen, ein anderer Checkout ohne Listen ist rot), kopiert das gebaute Artefakt außerhalb des Checkouts und prüft dort
  Kontoanlage und den Worker-Weg gegen das eingebettete Test-Modul; danach lädt `scripts/check-built-locks.mjs` die API- und
  SSR-Kopien aus `.next/server` und prüft, dass sie dieselben Fotosperren sehen. Die Worker-Tests in `pnpm test` bauen nach
  `.next/test-worker`, damit sie auch nach einem Produktionsbuild dieselbe native SQLite-Bibliothek nutzen.
- **Rauchtest** des Images (Docker, curl und die installierten pnpm-Abhängigkeiten nötig; Testcontainer und -Volumes
  werden danach entfernt):

  ```sh
  docker build -t packbinder:dev .
  scripts/smoke.sh packbinder:dev
  ```

  Die Fälle (a)–(m) stehen in CI und Gates. (k) baut und versiegelt nur synthetische Daten mit dem
  öffentlichen Testschlüssel.
- **arm64** braucht Emulation auf dem Rechner (`aarch64` als Ausgabe der ersten Zeile); fehlt sie, dort nur
  amd64 abnehmen:

  ```sh
  docker run --rm --platform linux/arm64 busybox uname -m
  docker buildx build --platform linux/arm64 --load -t packbinder:dev-arm64 .
  scripts/smoke.sh packbinder:dev-arm64 linux/arm64
  ```

## Umgebungsvariablen nur für Tests

Nie im Betrieb setzen. Die Betriebsvariablen stehen in der [README](../README.de.md#konfiguration).

| Variable | Wofür |
| --- | --- |
| `E2E_SEED` | `1` schaltet beim Start die Spiele aus `E2E_SEED_GAMES` ein, liest das Paket ein und schreibt synthetische Preispunkte; Mails werden angenommen, aber nicht versendet |
| `E2E_SEED_GAMES` | Kommagetrennte Spiel-IDs für `E2E_SEED` |
| `E2E_DATA_DIR` | Ordner mit den E2E-Testdaten; das Setup liest daraus den Export für `POST /api/restore` und den Einrichtungscode (`instance/setup-code`, lokal der Datenordner der App) |
| `PACKBINDER_TEST_MODULES` | `1` schaltet das eingebettete Fixture-Modul zu (Rauchtest, Standalone, E2E) |
| `PACKBINDER_TEST_IMAGE_URL` | Basis des lokalen Bild-Testservers für die Testquelle `demo-source` (Spec Bilder); nie ein echter Bildserver |
| `PACKBINDER_TEST_IMAGE_INTERVAL` | Mindestabstand der Testbildquelle in ms (Standard 0) |
| `TEST_PASSWORD` | Passwort für Testkonten; neue Tests verwenden kein festes Passwort |
| `TEST_TIME_FACTOR` | Faktor für Zeitgrenzen in Tests (`scaled(ms)`), in der CI `3` |

Tests rufen nie echte Server ab: `CATALOG_URL=off` oder ein lokaler Testserver.

## Katalog: Proben und Quellen

Spiel-Module, Recorder und Quellenabstände: [Katalog und Spiel-Module](architektur/katalog.md). Proben laufen nach
`pnpm build` mit `pnpm exec tsx` in einer Wegwerf-Instanz über den echten Admin-HTTP- und Worker-Weg und laden nur ein
Set bzw. eine Liste. Sie erfassen Worker-Heap und Prozess-`maxRSS` (einschließlich HTTP-Server).

| Spiel-ID | Katalog | Probe |
| --- | --- | --- |
| `pokemon` | TCGdex (EN-Drucke, deutsche Namen), Sealed aus Cardmarket | `scripts/probe.ts pokemon base1 /tmp/probe.json` |
| `one-piece` | Cardmarket-Einzelkarten mit Seltenheit aus punk-records, Sealed aus Cardmarket | `scripts/probe.ts one-piece <idExpansion> /tmp/probe.json` |
| `digimon` | Cardmarket-Einzelkarten mit Seltenheit und Set-Namen aus digimoncard.io, Sealed aus Cardmarket | `scripts/probe.ts digimon <idExpansion> /tmp/probe.json` |
| `vanguard` | nur Sealed aus Cardmarket | `scripts/probe.ts vanguard list /tmp/probe.json` |
| `riftbound` | Riot-Galerie, Sealed aus Cardmarket | `scripts/probe.ts riftbound <set> /tmp/probe.json` |
| `magic` | MTGJSON je Set, nur Frontseiten; Sealed mit Cardmarket-ID und Kategorie | `scripts/probe.ts magic KHM /tmp/probe.json` |
| `lorcana` | LorcanaJSON EN/DE; Sealed-Set über Cardmarket-Singles | `scripts/probe.ts lorcana 3 /tmp/probe.json` |

Ein vierter Parameter kann eine gefüllte ältere Datenbank-Kopie sein; die Probe migriert sie und prüft gleiche IDs und
0 neue Kandidaten nach erneutem Abgleich (Nachweis Teil 1). Zahlen und
Abweichungen: Nachweis Teil 2.

Die Quellen-Stichprobe `pnpm catalog:package probe --games pokemon,magic,lorcana,one-piece,riftbound` prüft ohne
Datenbank alle Listen, an denen ein Lauf abbricht, und je Modul die neuesten Sets (Standard drei). Exit 0 heißt keine
Abweichung in der Stichprobe, keine Vollprüfung ([Katalog](architektur/katalog.md)).

Was sonst nirgends steht:

- Der Quellen-Cache liegt unter `<DATA_DIR>/cache/sources`. Abrufe nutzen ETag bzw. Last-Modified; Bild- und Preisfelder
  werden vor dem Cache entfernt. TCGdex-Preise übernimmt die App nicht, nur die Zuordnungen.
- Je Lauf werden zehn der am längsten nicht geprüften Sets aufgefrischt; abgebrochene Sets bleiben `partial` und werden
  nachgeladen.
- Ein Paket-Export darf kein Spiel aus dem zuletzt veröffentlichten Paket verlieren. Fehlt eines, die Bau-Instanz
  wiederherstellen oder das Spiel mit abgleichen. Bauer, Register und Befehle: [Paket](architektur/paket.md),
  Messungen: Effizienz-Nachweis.

## Planer und Jobs

Der Planer protokolliert Läufe in `job_run` und holt beim Start höchstens einen verpassten Lauf je Job nach (letzter
geplanter Termin in `TZ`). Ein Job läuft nie mehrfach gleichzeitig; Katalog, Preise und Tagesstand teilen eine
Warteschlange. Der Start wartet nicht auf den Abgleich. Beim Stopp nimmt der Planer keine neuen Läufe an, beendet den
Worker und wartet auf laufende Jobs; erst danach schließen Datenbank und Instanzsperre.

| Job | Zeit (`TZ`) |
| --- | --- |
| `catalog-sync` (Paket-Download, Paket, Quellen) | 04:23 |
| `price-sync` | 06:41 |
| `collection-snapshot` (Tagesstand, auch nach dem Preisjob) | 22:53 |

## Wo das Verhalten steht

| Thema | Datei |
| --- | --- |
| Konten, Nutzertrennung, Transaktionen | [Konten](architektur/konten.md) |
| Katalog, Quellen, Module, Abgleich | [Katalog](architektur/katalog.md) |
| Paket, Download, Register, Bau, Daten-Repo | [Paket](architektur/paket.md) |
| Bestand, eigene Produkte, Wert, Tagesstand | [Bestand und Wert](architektur/bestand-wert.md) |
| Preisdateien, Profile, Ausreißer, Archiv-Import | [Preise](architektur/preise.md) |
| Addon-Vertrag, Export, Wiederherstellen, Konto-Import | [Addons und Export](architektur/addons-export.md) |
| Themes, Sprachen, Seiten, Upload-Vertrag, Gates der Oberfläche | [Oberfläche](architektur/oberflaeche.md) |
| Ideen und Abstimmung | [Ideen](architektur/ideen.md) |
| Sicherung, Umzug aus PKMN Studio | [Sicherung](betrieb/sicherung.md) · Umzug |

Ergänzend zu diesen Dateien:

- CSV-Export: Textzellen, die mit `=`, `+`, `-`, `@`, Tab oder CR beginnen, bekommen ein `'` davor (Schutz vor Formeln in
  Tabellenprogrammen).
- Geschenkte Stücke (Kaufpreis 0) zählen zum Einstand, liefern aber keinen Kaufpreis-Ersatz als Wert.

Die lokale E2E-Instanz läuft unter `http://localhost:3210`, damit WebAuthn einen geeigneten Relying-Party-Namen verwendet. Auch die CI nutzt localhost. Die Passkey-Proben verwenden ausschließlich virtuelle Chromium-Authenticators und synthetische Konten.

## Riftbound-Zuordnungen warten

`pnpm map:riftbound --cardtrader --work <Ordner außerhalb des Repos>` liest Galerie, Cardmarket-Export
und Guide, CardTrader und TCGCSV. `CARDTRADER_TOKEN` muss bereits in der Umgebung gesetzt sein;
nie als Argument übergeben. Cache und measurement.json bleiben im externen Arbeitsordner (Tagesordner).
Das Werkzeug schreibt nur belegte neue ID-Paare in `modules/games/riftbound/cardmarket-overrides.json`;
bestehende Overrides und automatische Treffer bleiben geschützt. Erst die gesamte Messung prüfen,
dann die erzeugten Paare committen. Details und Rückweg: [Katalog](architektur/katalog.md#riftbound).
