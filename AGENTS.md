# AGENTS.md — Packbinder

Landkarte für Agenten und Mitwirkende (English summary: map of the code base, the checks to run and the architecture
boundaries; the architecture docs under `docs/` are German). **Packbinder** ist eine offene, selbst hostbare Sammler-App für
Trading Card Games: Einzelkarten und Sealed, mehrere Spiele als Module, monatlicher Sammlungswert, Preis-Verläufe. Code unter
AGPL-3.0-only, Katalog-Daten unter CC BY-NC 4.0 ([ADR 0002](docs/adr/0002-katalog-ids-und-zuordnungsmuster.md)).

Dieses Repo ist der **öffentliche Spiegel** der Arbeitsquelle der Maintainer. Jeder Stand entsteht dort und wird hierher
exportiert (`MIRROR_SOURCE` nennt den Commit). Beiträge kommen als Pull Request hierher; die Maintainer übernehmen sie in die
Arbeitsquelle, mit Urheber im Commit, und schließen den PR mit Verweis auf den Spiegel-Commit, der sie enthält
([CONTRIBUTING](CONTRIBUTING.md)). Das öffentliche Image entsteht per Versions-Dispatch in dieser CI; Git-Tags und Releases bleiben bei den Maintainern.

## Projektseite

Die statische Projektseite liegt als eigenes Astro-Paket mit eigenem Lockfile in `site/`, getrennt von App-Prüfungen und Image.
Bau, Text-Lint, axe und E2E-Aufnahmen: [Projektseite](docs/betrieb/website.md).

## Wo was steht

| Was | Datei |
| --- | --- |
| Betrieb (Start, Konfiguration, Aktualisieren, Lizenzen) | [README](README.md) · [README.de.md](README.de.md) |
| Entwickeln, Proben und Test-Variablen | [Entwickeln](docs/entwickeln.md) |
| Beitragen (Übersetzung, Spiel-Modul mit `pnpm module:new` und `pnpm module:check`, Addon) | [CONTRIBUTING](CONTRIBUTING.md) |
| Marke, Farben, Schrift, Ton, Barrierefreiheit | [DESIGN.md](DESIGN.md) · [Logo](docs/design/logo/README.md) |
| Entscheidung Katalog-IDs und Zuordnungsmuster | [ADR 0002](docs/adr/0002-katalog-ids-und-zuordnungsmuster.md) |
| Konten, Nutzertrennung, Transaktionen, Passkeys | [Konten](docs/architektur/konten.md) |
| Katalog, Quellen, Module, Abgleich, Korrekturen | [Katalog](docs/architektur/katalog.md) |
| Paket, Register, Bau | [Paket](docs/architektur/paket.md) |
| Preise (Profile, Preisdateien, Ausreißer) | [Preise](docs/architektur/preise.md) |
| Bestand, eigene Produkte, Wert, Tagesstand | [Bestand und Wert](docs/architektur/bestand-wert.md) |
| Addon-Vertrag, Export, Import | [Addons und Export](docs/architektur/addons-export.md) |
| Bilder | [Bilder](docs/architektur/bilder.md) |
| Ideen und Abstimmung | [Ideen](docs/architektur/ideen.md) |
| Bestandsbuch: sechs Schriftrollen, Zeilen mit Haarlinien, Admin-Galerie, Sonderwerte-Gate; Themes, Sprachen und E2E | [Oberfläche](docs/architektur/oberflaeche.md) |
| Registrierung mit Mailnachweis, Mailweg (Resend oder SMTP); Sicherung und Rücksicherung | [Registrierung](docs/betrieb/registrierung.md) · [Sicherung](docs/betrieb/sicherung.md) |
| Änderungen je Version | [CHANGELOG](CHANGELOG.md) |

## Arbeiten und prüfen

- Node.js 24, pnpm aus `packageManager`, `corepack enable`, `pnpm install --frozen-lockfile`, `DATA_DIR=<lokaler Ordner> pnpm dev`.
- Vor jedem Commit: `pnpm lint`, `pnpm typecheck`, `pnpm test` (seriell). Produktionsprüfung: `pnpm build`, `pnpm test:standalone` (Standalone-Baum = Image, nur die Erlaubt-Liste aus `scripts/prune-standalone.mjs`).
  Oberfläche: nach `pnpm build` `pnpm test:e2e` (Playwright, Chromium und iPhone-Proben mit WebKit); gegen ein Image wie in der CI `scripts/e2e-ci.sh <image>`.
- Größen- und Speicherproben separat und seriell: `pnpm test:scale`, `pnpm test:memory` (fester V8-Heap 384 MiB,
  Prozess-`maxRSS` unter 1 GiB).
- Ladezeiten mit synthetischen Daten: `scripts/load-times.ts seed|pages|parts|workers --dir <ordner>` über `pnpm exec tsx`.
  `parts --day JJJJ-MM-TT` liefert Zeiten und Ergebnis-Digests; `pages --cpu-prof-dir <ordner>` profiliert die gestarteten Server.
  Ablauf: [Entwickeln](docs/entwickeln.md#prüfen).
- Container: `docker build -t packbinder:dev .`, dann `scripts/smoke.sh packbinder:dev`.
- CI (`.github/workflows/ci.yml`, GitHub-Runner, ohne Secrets): bei Push auf `main`, Pull Requests und manuell jedes Mal alles,
  ohne Auswahl nach Pfaden: Lint, Typen, Tests, Größen- und Speicherproben; Image für amd64 mit Rauchtest und E2E, Image für
  arm64 (`ubuntu-24.04-arm`) mit Rauchtest. Ein Versions-Dispatch auf `main` veröffentlicht nach den Prüfungen das öffentliche Image (siehe unten).
- Tests rufen nie echte Server ab (lokaler Server, `CATALOG_URL=off`).
- Sprache der Doku Deutsch mit Umlauten; Code und Bezeichner englisch oder wie im Ökosystem üblich.

## Architekturgrenzen

- Katalogkorrekturen (Spec Katalog korrigieren): Felder von `catalog_item` schreiben nur Abgleich, Paketimport, Beförderung und `src/core/catalog/corrections.ts`;
  jeder dieser Wege wendet die bestätigten Korrekturen an (`correctRecord` im Abgleich vor Druckprüfung und Hash, `applyCorrections` je Paket-Stapel und im Alias)
  und führt die Quellbasis nach. Ein neuer Schreibweg braucht beides und einen Test „bleibt nach dem Abgleich“. Vorschläge sind Nutzerdaten (`repo/corrections.ts`),
  Bestätigen und Umwandeln nur unter `src/core/userdata/instance/corrections.ts`. [Katalog](docs/architektur/katalog.md#korrekturen-spec-katalog-korrigieren-stufe-1).

- Yu-Gi-Oh!: feste Zuordnungen nur über `modules/games/yugioh/mapping/prints.jsonl` und `pnpm map:yugioh`; der Loader ergänzt eindeutige Drucke und Ausschlüsse nur mit dem Präfix der Expansionsentscheidung; Preiszeilen ohne Druck (`setCode: null`) bleiben offen. Preisbelegte Seltenheiten haben Vorrang, sonst gilt die feste Liste `modules/games/yugioh/rarities.ts`; unbekannte Werte bleiben offen. Kein Preisabgleich im App-Lauf, CardTrader nur als Messung im Werkzeug (`--cardtrader`), ohne Einträge in die Zuordnungsdateien und ohne App-Zugriff. [Katalog](docs/architektur/katalog.md#yu-gi-oh).

- One Piece: Nummer nur aus dem Code am Ende des Cardmarket-Namens (`productCode`), bei mehreren Produkten je Code und Expansion mit `·<idProduct>`, nie nach Rang; Seltenheit nur aus punk-records über den Basiscode, abweichende oder unbekannte Werte bleiben offen. Set-Namen ins Paket nur aus `modules/games/one-piece/expansions.ts` (Cardmarket-Namen, nie Pack-Titel von punk-records); Sealed hängt nur an einem Set mit Tabellennamen. [Katalog](docs/architektur/katalog.md#one-piece).

- Digimon: Nummer nur aus dem Code am Ende des Cardmarket-Namens (`productCode`), bei mehreren Produkten je Code und Expansion mit `·<idProduct>`, nie nach Rang; Seltenheit und Set-Namen nur aus digimoncard.io (ein Abruf je Lauf, gelesen nur `id`, `rarity`, `set_name`), unbekannte Werte bleiben `?`. Set-Namen ins Paket nur aus `modules/games/digimon/expansions.ts` (Cardmarket-Namen, nie `set_name` der API); Sealed hängt nur an einem Set mit Tabellennamen. Eigenes Modul, One Piece bleibt unberührt. Vanguard nur Sealed über `createSealedModule`. [Katalog](docs/architektur/katalog.md#digimon).

- Riftbound: Zuordnung nur für (Set, Name) mit genau einem Galerie-Druck und einem Produkt (bestimmt vor den Overrides) bei einer Lücke gegen `totalItems` nur für normale Drucke (ohne `a` und `*`), sonst nur über `modules/games/riftbound/cardmarket-overrides.json` mit Beleg im Nachweis; ein Override entzieht das Produkt allen anderen Karten, eine Mehrfachgruppe ihre Produkte ihren Drucken über `withdrawnKeys` (Abgleich entfernt Quell- und Preisschlüssel, nie den Primärschlüssel). Pflichthinweise von Quellen nur über `notice` am Quellen-Modul und `sourceNotices`. [Katalog](docs/architektur/katalog.md#riftbound).

- Alle Nutzertabellen klassifizieren, Konto löschen über das Register. Nutzerzugriffe ausschließlich
  über `repo/` mit erstem Parameter `ctx: UserContext`; Instanzzugriffe nur im Kern unter
  `src/core/userdata/instance/`. Synchrone `BEGIN IMMEDIATE`-Transaktionen, keine async-Callbacks; reine Lesewege (Bestand, Übersicht,
  Bewertung im Tagesstand) in einer synchronen Lesetransaktion (`collectionRead`/`runInReadTransaction`), die nichts schreibt.
  Regeln und Ausnahmen: [Konten](docs/architektur/konten.md), [Bestand](docs/architektur/bestand-wert.md).
- Posten haben einen Status (`active|opened|sold|ordered`, Spec Öffnen, Spec Bestellt): Leser zählen nur `active`; jede Abfrage auf `collection_entry` nennt
  den Status oder steht mit Grund auf der Ausnahmeliste (Gate `tests/gates/entry-status.test.ts`). Öffnen und Verteilen des Einstands
  nur über `src/core/collection/opening.ts`/`distribution.ts`; der Öffnungsbaum bleibt im Konto, Sealed, `opened`, ohne Zyklus.
  [Status und Öffnen](docs/architektur/bestand-wert.md#status-und-öffnen-spec-öffnen-plan-o1o2).
- Spiel- und Quellen-Wissen ausschließlich in registrierten Modulen unter `modules/games/` und
  `modules/sources/`; Kern bleibt neutral. Vertrags- und Fixture-Gates: [Katalog](docs/architektur/katalog.md).
- Katalog-Paket `catalog/v1`: signierte Kopie vor Änderungen prüfen, Instanz-Importe in 100er-Stapeln. Download
  (`CATALOG_URL`) nur im Worker, Signatur vor Nutzdaten, schreibt nur unter `DATA_DIR/catalog/` ohne Symlinks (`assertCatalogPaths`); Wahl des Pakets nur über
  `currentPackageDir`, nie unter der Untergrenze `packageFloor`. Tests rufen nie echte Server ab (lokaler Server, `CATALOG_URL=off` in `envFor`).
  Daten-Repo und Schlüssel, Lizenzgrenzen, Register-Aliase, Bau- und Aktivierungsreihenfolge:
  [Paket](docs/architektur/paket.md). Daten-Bau nur im Daten-Repo, Bauer dort **< 2 GiB**;
  Instanz-Gates bleiben bei 384 MiB Heap und 1 GiB RSS.
- Preise liegen je Spiel in `DATA_DIR/prices/<spiel>.sqlite` (nur bei Änderung, Zeiträume, `import_run`). SQL darauf nur
  unter `src/core/db/prices/`; lesen nur über `withPriceRead` (eine Lesetransaktion je Datei und Berechnung), schreiben nur
  der Worker. Noch nicht umgezogene Spiele lesen über den Altadapter aus `price_point`. Profil (Hobby, Sammler, Pro), Umfang
  des Imports und Sichtbarkeit nur in `src/core/pricing/visibility.ts`; Verlauf für Konten nur über `itemPriceHistory`
  (fremde (Objekt, Variante) bei Hobby und Sammler nie, auch nicht ihre Verfügbarkeit). Ausreißer markieren statt ändern
  (`decideOutlier`, Summen über den zugelassenen Wert). Archiv-Lückenmodus `--gap` nur für Produkte und F < L,
  ohne Schema- oder `commitStage`-Änderung; nur `source:<id>:gap_first_own` speichert F dauerhaft. [Preise](docs/architektur/preise.md).
- Katalog-Seiten lesen nur über `src/core/catalog/repo/browse.ts`, alle Karten eines Spiels über `catalogGameCards` (Seiten in SQL, zwei Stufen),
  Set-Fortschritt über `setProgress`; Summen über Katalogpreise
  (Kosten bis vollständig) nur über den Summenmodus `admittedCatalogUnitsSync` (zugelassener Wert, Schlüssel gebündelt, ab Sammler).
  Sortierwerte und Mindestwert der Katalog-Listen nur über `catalogSortValuesSync` (Regeln von `catalogPrices`, eine Lesesitzung; Spec TCG-27).
  [Bestand und Wert](docs/architektur/bestand-wert.md).
- Worker-Läufe (`catalog-sync`, Preis-Jobs, Tagesstand) nur über die gemeinsame `workerQueue` (`src/core/jobs/queue.ts`); ein Job
  darin wartet nie auf einen anderen der Queue. Ersteinrichtung: Zustand nur über `setupStatus`, Abschluss nur über `completeSetup`
  (`BEGIN IMMEDIATE`, `SETUP_DONE` bei gesetztem Marker), Kette `setup-bootstrap` mit Startaufgabe. [Preise](docs/architektur/preise.md).
- Geld in Minor je Währung (EUR, USD über TCGCSV), nie über Währungen addieren oder umrechnen; Summen je Währung über
  `collectionValue(...).byCurrency`, Kaufpreis-Ersatz und Einstand nur in der Kaufpreiswährung. Niemals fehlenden Preis als 0 zeigen. Preise nur für benötigte IDs,
  eigene Produkte privat ohne Marktwert; Tagesstände kontogebunden. Quellen aus und unbekannte
  Quellen in wiederhergestellten Tagen nutzen damaligen Kaufpreis-Ersatz; nur die reservierte Quelle `imported` (übernommener Wertverlauf,
  `src/core/pricing/imported.ts`, nie ein Quellen-Modul) zählt mit dem gespeicherten Wert. [Bestand und Wert](docs/architektur/bestand-wert.md).
- Ideen im Kern (`src/core/ideas/`, Schalter `ideasEnabled`, Standard aus): Stimmen und Vorschläge sind Nutzerdaten,
  freigegebene Ideen Instanzdaten ohne Urheber; über alle Konten nur Zahlen aus `src/core/userdata/instance/ideas.ts`,
  nie eine Konto-ID. Seite `/ideen` und Verwaltungs-Tab `…/verwaltung/ideen` nur bei eingeschaltetem Schalter
  (Verwaltung nur Admin), Fußzeilen-Link nur eingeschaltet; das Ganze über `IdeasList`/`AdminIdeas`
  (`idea-view.tsx`/`admin-ideas.tsx`) mit den gebundenen Actions. Themen sind Instanzdaten aus der festen Liste
  `src/core/ideas/topics.ts`, nur Admins setzen sie. Exportierte Themen sind Referenz-Metadaten und schreiben beim
  Restore keine Instanzideen. Startpflege in `seed-upgrade.ts` hebt Marker 1 auf 2 an und erhält Admin-Änderungen
  sowie IDs und Stimmen. [Ideen](docs/architektur/ideen.md).
- Bilder (Spec Bilder): Quellen nur über `images` im Quellen-Modul, der Kern speichert nur `imageRef`. Ausgeliefert nur über
  `GET /api/images/catalog/<id>/<größe>` mit Sitzung, bei Bilder an und eingeschaltetem Spiel (`private, no-cache`, ETag), nie freie URLs;
  Laden nur von Modul-Hosts mit Grenzen (`src/core/images/download.ts`), Speicher nur unter `DATA_DIR/images/` ohne Symlinks
  (`assertImagePath`). Eigene Fotos nur an den Eigentümer (`entry_photo`, Nutzerdaten); Freigabe als Katalogbild nur durch ein anderes
  Konto, danach Instanzdaten ohne Urheber. Cardmarket nie in Bildpfaden (Gate `image-paths`), der Bildspiegel bleibt neutral; bei Karten
  kommt er zuerst (Frist 2 s, nach drei Fehlschlägen eine Minute Pause), bei Sealed zuletzt. Vorab laden
  nur per Befehl bei gestoppter App. [Bilder](docs/architektur/bilder.md).
- Import aus anderen Apps (Spec Fremd-Import): Profile, Spaltennamen und Wertetabellen nur in `src/core/exchange/csv-profiles.ts`, erkannt an den Spaltennamen; das eigene Format bleibt unverändert (Werte, Kennungen, Fehler). Spiel, Zuordnung über Set und Nummer und Druck nur über `GameModule.imports` (`only` höchstens ein Modul je Profil, `categories`, `matchSetNumber`, `variant`). Ohne Währungsspalte kein Kaufpreis, nur ein Hinweis in der Notiz; ein Druck ohne Abbildung bleibt `import_pending.variant_hint`, die Manifest-Prüfsumme nimmt ihn nur gesetzt auf. [Addons und Export](docs/architektur/addons-export.md#csv-import-in-zu-klären-spec-csv-bestellt-abschlag-1).
- Wunschliste nur über `collection/wishlist.ts` und `repo/wishlist.ts`, nur Katalogobjekte, höchstens 5.000 je Konto; Preise nur über den Summenmodus, nie die Rohwerte von `catalogPrices`. Übersteht `--replace-import`.
  Rückblick nur über `pricing/review.ts` (Monatswert = Mittel der Tageswerte, nie 0 für einen fehlenden Monat; Top und Flop nur mit derselben Quelle an beiden Tagen). [Bestand und Wert](docs/architektur/bestand-wert.md).
- Monatsbericht (Spec Monatsbericht): Zahlen nur aus `pricing/review.ts`, Text nur über `monthlyReportText` und nie mit Beträgen aus Kaufpreis, Einstand, Gewinn, Erlös, Gebühren oder Ersatz. Versand nur im Job `monthly-report` über `workerQueue`: erst verbuchen (Marker und Token in einer Transaktion), dann senden, nur `MailError` nimmt zurück. Abmeldelink nur als Hash in `monthly_report_token`; `POST /api/monthly-report/unsubscribe` ist die einzige Route ohne Sitzung außer Better Auth (`GUARD_EXEMPT`, Importe nach `EXEMPT_IMPORTS`). [Bestand und Wert](docs/architektur/bestand-wert.md#monatsbericht-per-mail-spec-monatsbericht).
- Privatmodus: Beträge von Kaufpreis, Einstand, Differenz, Gewinn, Erlös, Gebühren und Kaufpreis-Ersatz tragen `sensitive`; verdeckt wird per CSS, ein Sichtschutz, keine Sicherheit. [Oberfläche](docs/architektur/oberflaeche.md#privatmodus-spec-funktionspaket-3).
- Passkeys ausschließlich über `src/core/auth/passkey.ts` und die gebundenen Server Actions; alle sieben HTTP-Pfade bleiben deaktiviert. Hinzufügen und Entfernen brauchen eine unter zehn Minuten alte Sitzung, höchstens zehn Passkeys je Konto. Verifizierte UV-Flags erzwingen die Plugin-Hooks. Passwort-Reset widerruft Passwort, Sitzungen und Passkeys atomar; eigener Passwortwechsel behält Passkeys. `auth-cleanup` räumt täglich über `workerQueue` auf. [Konten](docs/architektur/konten.md#passkeys).
- Mailweg (Spec SMTP): genau einer, Resend (`RESEND_API_KEY`) oder SMTP (`SMTP_URL`), beide zusammen sind ein Konfigurationsfehler. „Mailweg vorhanden“ nur über `mailConfigured` (`src/core/config.ts`), Versand nur über `createMailer` und `SendMail`. SMTP bekommt nur die geprüften Felder aus der Konfiguration, nie die URL; Zertifikatsprüfung immer an, Klartext nur mit `SMTP_INSECURE`. `MailError` nur, wenn die Mail sicher nicht angenommen ist (Ablehnung, Anmeldung, TLS), sonst ein unklarer Fehler. Meldungen nennen nur Host und Port. Tests nur gegen Fake-`fetch` oder den lokalen Testserver `tests/helpers/smtp.ts`. [Konten](docs/architektur/konten.md), [Betrieb](docs/betrieb/registrierung.md).
- Offene Registrierung braucht Mailversand; neue Konten erhalten bis zum eigenen Einmaltoken-Nachweis keine Sitzung. Erstkonto und bestehende Konten gelten als bestätigt. Token und stündlicher Versandzähler nur in `src/core/auth/email-verification.ts`; Aufräumen nach sieben Tagen über das Register, gültige Links schützen bis zum Ablauf. [Betrieb](docs/betrieb/registrierung.md).
- Anmeldung: Drosselung und Geräte-Cookie nur in `src/core/auth/sign-in-limit.ts`, für HTTP und Server Action gemeinsam, auch für das aktuelle Passwort beim Passwortwechsel; über HTTP nur die Better-Auth-Endpunkte aus `AUTH_HTTP_ENDPOINTS` (Gate `endpoints.test.ts`); `/api/health` gibt ohne Admin-Sitzung nur `status` und `db`, nie über fälschbare Kopfzeilen mehr. Rücksicherung und Erststart mit leerem `DATA_DIR` nur abgeschirmt. Einrichtungscode für das Erstkonto nur in `src/core/auth/setup-code.ts`, geprüft im Registrierungsabschnitt, verbraucht erst nach vollständig gelungener Registrierung; öffentlich registrieren genau zwei Wege (Server Action `register` mit `public: true`, `POST /api/auth/sign-up/email` mit `X-Setup-Code`), interne Aufrufe von `signUpServer` ohne Code (Gate `endpoints.test.ts`). [Konten](docs/architektur/konten.md), [Sicherung](docs/betrieb/sicherung.md).
- Addons erhalten ausschließlich die gebundene API aus `public.ts` (Typen); keine DB oder Kontextfabrik.
  Migrationen, Lebensdauer, Hosts und Isolation: [Addons](docs/architektur/addons-export.md).
- Export enthält Nutzerdaten und vollständige Objektmetadaten, keine Anmeldedaten oder Marktpreispunkte.
  Wiederherstellen nur ins leere Konto mit dauerhaftem Marker und neuer ID-Abbildung;
  beförderte eigene Produkte werden bei unbekanntem Ziel selbst privat wiederverwendet.
  [Export und Wiederherstellen](docs/architektur/addons-export.md).
- Konto-Import (Umzug aus PKMN Studio): Importer unter `modules/importers/<quelle>/` erzeugen einen Plan ohne Datenbank; der Kern
  schreibt ihn mit `importPlan` in einer Transaktion ins leere Konto (eigene Themes und Tagesstände bleiben). Befehle nur bei
  gestoppter App unter `packbinder.lock`, Ausgabe nur Anzahlen. Importierte eigene Produkte sind zurückgehalten (`review_held_at`):
  keine Prüfliste, keine Beförderung, bis der Eigentümer sie zur Prüfung gibt. Öffnungen kommen als Baum mit verteiltem Einstand,
  Verkäufe als `sold`. Was nicht übernommen werden kann, kommt in die Liste „Zu klären“ (`import_pending`, Nutzerdaten, Teil des
  Manifests); Zuordnen, eigenes Produkt, Sprache wählen und Verwerfen nur über `src/core/collection/pending.ts` bzw.
  `pending-actions.ts`. Ein Cardmarket-Treffer aus der Zuordnungsdatei gilt nur mit passender Nummer (`numbersAgree`, auch in `learnSets` und im
  Preisarchiv); Karten ohne passenden Treffer über gelerntes Set und Nummer, nie über den Namen. Jeder Import legt ein Manifest
  ab; `--replace-import` ersetzt nur einen genau unveränderten Import samt Liste (einmalig ohne Manifest: `--legacy-unchanged --expect
  P/O/E`), alles in einer Transaktion.
  [Konto-Import](docs/architektur/addons-export.md#konto-import-umzug-aus-pkmn-studio).
- Wertverlauf übernehmen (einmalig, Spec Karten §3): `pnpm import:value-history --to <E-Mail> --file <datei.json> [--dry-run]` (im Image
  `node dist/import/value-history.mjs`), nur bei gestoppter App, eine Transaktion, Ausgabe nur Anzahlen; Format und Prüfung nur in
  `src/core/exchange/value-history-import.ts` (ohne Herkunftswissen), schreibt nur Tage vor dem ersten eigenen Tagesstand.
- Bestellungen in „Zu klären“: `pnpm import:pending --to <E-Mail> --file <datei.json> [--dry-run]` (im Image `node dist/import/pending.mjs`), nur bei
  gestoppter App unter `packbinder.lock`, eine Transaktion, Ausgabe nur Anzahlen; Format und Prüfung nur in `src/core/exchange/pending-import.ts`,
  Kennungen in `order_import_key` (Nutzerdaten), Zeilen nicht im Manifest.
- Archiv-Import der Preishistorie: `pnpm import:price-archive --game <spiel> --source <quelle> --file <csv.gz> [--dry-run]` (im Image
  `node dist/import/price-archive.mjs`), nur bei gestoppter App und umgezogenen Preisen; Zuordnungen je (Spiel, Quelle) in
  `modules/importers/index.ts`. Eigener Schreibweg nur bis zur dauerhaften Archivgrenze (`price_archive`, Preisdatei Version 4);
  eigene Abrufe, `price_current`, eigene Zeiträume und Ausreißer bleiben unberührt.
  [Archiv-Import](docs/architektur/preise.md#archiv-import-umzug-aus-pkmn-studio-teil-2).
- Oberfläche nur mit Theme-Tokens und next-intl-Schlüsseln: keine Farbwerte oder Tailwind-Palettenklassen in
  `src/app` und `src/components`, kein fester Text in JSX und Text-Attributen, jeder Schlüssel in
  `messages/de.json` und `messages/en.json` (Gates `ui-tokens`, `i18n`). Seiten setzen sich aus den [Bausteinen](docs/architektur/oberflaeche.md#bausteine) zusammen;
  rohe `<button>`, `<input>`, `<textarea>`, `<select>` nur unter `src/components/ui/` und auf der Ausnahmeliste (Gate `raw-controls`). Themes sind nur Werte nach
  `src/core/themes/format.ts`; mitgelieferte unter `modules/themes/<id>/theme.json` bestehen den Kontrast-Vertrag.
  Jeder Weg zu `themeCss` läuft durch `parseTheme` (Hochladen, Eigene Farben, Wiederherstellen, gespeicherte Themes).
  Pfade übersetzt in `src/i18n/routing.ts`; alte Adressen leiten in `next.config.ts` (`redirects`) dauerhaft um. Menüpunkte
  an einer Stelle in `src/components/app/main-shell.tsx` (höchstens fünf), Einstellungen als Tabs (`settings/layout.tsx`,
  `tab-bar.tsx`), Verwaltung mit Unter-Tabs hinter `requireAdminPage`. Katalog-Seiten lesen nur über `src/core/catalog/repo/browse.ts`
  (Filter und Seiten in SQL), Preise nur über `catalogPrices` (eigene Variante). Beträge nur mit Währung (`Money` mit `currency`, je
  Kontowährung getrennt); Quellennamen nie am Wert, nur in der Fußzeile `PriceFooter` (Spec Preise §7.7b). Prüfen nur in eingeschalteten Spielen mit eigenem
  Posten (`reviewGameIds`, `reviewState` in `src/core/collection/confirm.ts`); Suche nur im eigenen Bestand
  (`searchOwnEntries`) und im Katalog eingeschalteter Spiele. Server Actions nur über `userAction`/`adminAction` aus
  `src/app/_lib/action.ts` mit der Kontokennung als erstem Argument (Client: `useScopedAction`, sonst `ACCOUNT_CHANGED`),
  `publicAction` ausschließlich für Anmelden und Registrieren; Fehler als Code mit Meldung
  in beiden Sprachen (Sammeltest). Seiten im angemeldeten Bereich rufen `requirePageUser`.
  Unbekannte Adressen liegen in `[locale]/[...rest]` außerhalb dieses Bereichs; `[locale]/not-found.tsx` lädt
  den App-Rahmen nur mit gültiger Sitzung, sonst den öffentlichen Rahmen (beide Status 404).
  Jeder Route-Handler ruft einen Auth-Helfer auf oder steht mit Grund in der Ausnahmeliste (Gate `route-auth`); neuer Auth-Helfer ⇒ in `tests/gates/route-auth-rules.ts` aufnehmen.
  Route-Handler, die Daten
  annehmen, nur über den Upload-Vertrag (Ausnahme: Abmeldelink des Monatsberichts, siehe oben) `readUpload` bzw. für große Dateien `readUploadToFile` (`src/app/_lib/upload.ts`: Sitzung, `Origin` = `BASE_URL`,
  Kontokennung, Content-Type, Byte-Grenze, dann parsen; Gate `write-routes` prüft jeden `POST`/`PUT`/`PATCH`/`DELETE`
  unter `src/app/api/` außer Better Auths Catch-all); Downloads über `download` (Sitzung, nur eigene Daten).
  `E2E_SEED` nie im Betrieb.
  [Oberfläche](docs/architektur/oberflaeche.md).

- Riftbound: Mehrfachdrucke nur über belegte `cardmarket-overrides.json`; `pnpm map:riftbound --cardtrader --work <externer Ordner>`
  nutzt CardTrader ausschließlich im Wartungswerkzeug und verlangt TCGCSV-Nummer oder bei deren Fehlen Preisniveau.
  Jeder Widerspruch sperrt; bestehende Overrides und automatische Treffer bleiben geschützt.
  Token nur aus CARDTRADER_TOKEN in der Umgebung. Keine CardTrader-Rohdaten oder Zugriffe in App und Paket.

  Die Produktreihenfolge ist eine zusätzliche Sperre; Abweichung nur mit positiver Preisstütze. Der Cardmarket-Link stammt aus
  CardTrader, TCGCSV bestätigt die Drucknummer. Gate: tests/gates/cardtrader-boundary.test.ts (keine ausführbaren Client-Importe
  oder Endpunkte außerhalb der beiden Clients und der beiden Werkzeuge).

- Öffentliches Image: CI-Dispatch auf `main` mit `version` passend zu package.json und Changelog.
  Volle Prüfungen, native amd64-/arm64-Bauten mit Rauchtest, amd64 zusätzlich E2E; erst danach Version und `latest`
  unter `ghcr.io/packbinder/packbinder`. Leere Version prüft nur. Nur eingebauter GITHUB_TOKEN mit packages: write,
  keine zusätzlichen Secrets, kein Git-Tag. Plattform-Zwischenstände tragen Laufkennung. Das öffentliche Image enthält
  kein Paket; der erste volle Kataloglauf lädt es über `CATALOG_URL`. Ohne Download greift der Quellenabgleich weiter.
  Vor Plattform-Push und Veröffentlichung prüft `scripts/check-public-catalog.mjs` den öffentlichen Paketwegweiser.
- Der private Bildspiegel wird in der Bildroute nur Admin-Konten zugänglich gemacht, einschließlich gespeicherter Kopien.
  Die Kontenobergrenze in der Verwaltung zählt auch unbestätigte Konten; leer bedeutet keine Grenze.

- netdeck ist auf Instanzen und im Paketbau standardmäßig an; ohne Quellenabruf bleiben neue Cyberpunk-Sets
  und -Karten aus. Vorhandene Instanz-Schalter bleiben erhalten.
- Die private PKMN-Zuordnung fehlt hier und im öffentlichen Image. `build:import` verträgt die
  fehlende Datei nur mit `MIRROR_SOURCE` und entfernt alte Build-Kopien. Tests nutzen im Spiegel
  `synthetic-id-map.jsonl.gz`; privat sind echte Quelldatei und bytegleiche Laufzeitkopie Pflicht (Standalone und Rauchtest).
- Der Site-Bau stellt `catalog/LICENSE-DATA.md` unter `/catalog/LICENSE-DATA.md` bereit.

Der Import-Bau entfernt außerdem die von Next.js übernommene Quellkopie der PKMN-Zuordnung aus dem Standalone-Baum.
Im privaten Image bleibt nur die benötigte Kopie unter `dist/import/`; im öffentlichen Image fehlt sie ganz.

Katalogzahlen: Spiel-, Karten- und Produktseiten begrenzen `catalogGames(ctx, gameId)` vor den SQL-Aggregationen auf ihr Spiel; die Übersicht zählt weiterhin alle Spiele.

Pokémon-Sealed: Die private Zuordnungsdatei fehlt hier. Optionale private Dateien werden über zur Laufzeit
zusammengesetzte Dateipfade gelesen, ohne statische Imports oder `new URL(<Dateipfad>, import.meta.url)`.
Ohne Datei bleiben vorhandene Paketschlüssel erhalten. Private Builds tragen die Zuordnung nur neben
Worker und Import in `dist/<worker|import>/mapping/`, ohne Quellkopie unter `modules/` im Standalone-Baum.
