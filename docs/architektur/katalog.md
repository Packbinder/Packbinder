# Katalog und Spiel-Module

Verbindliche Detailregeln zur [Landkarte](../../AGENTS.md). Pfade im Text gelten ab Repo-Wurzel.

## Katalog und Spiel-Module (M3a und M3b)

- Vertrag: `src/core/modules/game-manifest.ts`, `game-module.ts`, Datensätze in
  `src/core/catalog/records.ts`; Module ausschließlich unter `modules/games/` und in dessen `index.ts`.
  Ein Lader bekommt `LoaderContext` mit Quellenabruf und Importzuständen, keine Datenbank.
- Quellen stehen ausschließlich unter `modules/sources/`, registriert in dessen `index.ts`;
  Kern-Zugang `src/core/modules/sources.ts`, Vertrag `source-module.ts`. Rechte, Hosts, Abstände,
  Anzeigename `name` (Pflicht für Quellen mit `parseProductUrl`), `keys: one|many`, Katalog-/Produktlisten-/Preis-Fähigkeiten und `packageFields` stehen im Quellen-Modul.
  Preisquellen nennen genau eine Währung `currency` (alle Preisfelder in ihr), `defaultEnabled` (Standard des Schalters, `sourceEnabled`),
  optional `requestBudget.perDay` (begrenzter Mehrfachabruf), `marketLanguages` (Marktwerte nur für Posten dieser Sprachen) und
  `exclusivePriceKeys` (Schlüssel mehrerer Objekte sind mehrdeutig); Einzelheiten: [Preise](preise.md#usd-über-tcgcsv-teil-4).
  Spiel-Manifeste nennen `sources: Record<sourceId, config>`, Hauptquelle, Preis-Regeln je Variante
  und Quelle sowie `sealedPriceKeys` und `sealedCategories: { source, map }`.
  Herkunft und freigebbare Felder: `src/core/catalog/fields.ts`; eigene Zuordnungen tragen `packbinder`
  (reserviert, keine Quellen-ID). Die Aufnahme erzwingt diese Herkunft für `setKey`, `category` und
  `priceKeys`; der Vertrags-Test lehnt andere Herkunft dafür ab. Jeder gesetzte Inhaltswert braucht
  eine Herkunft, auch Set-Codes.
  `ctx.log` kann positive ganzzahlige JSON-Zähler `excludedSets`, `skippedCategory` und
  `skippedNoKey` sowie
  `{ invalid: { source, externalId, reason: 'not-found'|'schema' } }` melden.
  `ApplyResult.skipped.noKey` zählt Datensätze ohne den für ihre Art benötigten Aufnahmeschlüssel
  (etwa Magic-Sealed ohne `mcmId`), ohne Eintrag in `invalidRecords`; die Zahl steht im Job-Ergebnis.
  `ApplyResult.skipped.invalid` zählt dauerhaft fehlerhafte Datensätze;
  `invalidRecords` protokolliert Quelle, ID und Grund im Job-Ergebnis, keine Rohdatensätze.
- `tests/contract/game-modules.test.ts` prüft volle und Sealed-Fixtures sowie alle Fehler von `broken`;
  `modules/games/pokemon/loader.test.ts` prüft das echte Modul mit aufgezeichneten Quellen.
  Gate `tests/gates/game-agnostic.test.ts`: String-Literale für Spiel-, Quellen- und
  Varianten-IDs unter `src/` verboten (Tests ausgenommen), auch für Quellen ohne ein verwendendes Spiel.
  Es gibt keine Kern-Quellen. `source-modules.test.ts` gleicht eine erfundene Quelle ohne Cardmarket ab
  und prüft `packageFields` aller Quellen gegen die feste Lizenzfreigabe aus Plan/ADR 0001.
  Der Abruf folgt höchstens drei Weiterleitungen (301/302/307/308), ausschließlich über HTTPS
  innerhalb der Hosts desselben Quellen-Moduls. Der Quellenabstand gilt für jeden Schritt;
  der Cache bleibt unter der ursprünglichen URL. Abruffehler nach Weiterleitungen nennen
  die Ziel-URL und die ursprüngliche URL.
  Gate `fixture-content.test.ts`: JSON- und TypeScript-Fixtures ohne Bild-/Preisfelder (Ausnahme: Preis-Guide-Fixtures unter `modules/sources/cardmarket/fixtures/`, ausschließlich vom Recorder ersetzte synthetische Zahlen) und Bild-URLs; übrige Fixture-Dateien
  werden auf Bild-URLs geprüft.
- Katalogtabellen sind Instanzdaten. Synchrone Transaktionen nur über `src/core/db/tx.ts`
  (`runInTransaction`, `BEGIN IMMEDIATE`); jede Verbindung hat `busy_timeout=5000`.
  Migrationen laufen mit `readMigrationFiles` in einer eigenen synchronen Schleife: Fremdschlüssel
  vor `BEGIN IMMEDIATE` aus, alle offenen Migrationen und Drizzle-Journalzeilen in einem Stapel,
  `foreign_key_check` vor Commit, sonst Rollback; Fremdschlüssel im `finally` wieder an und geprüft.
  Jeder Fremdschlüssel auf `catalog_item.id` und `catalog_set.id` braucht `ON UPDATE CASCADE`;
  `tests/gates/catalog-references.test.ts` prüft auch künftige Tabellen und implizite Primärschlüssel-Verweise. Gefüllte M3a-Fixture:
  `tests/fixtures/db/after-0003.sqlite` (synthetisch, mit offenen Kandidaten im alten Format).
- Identität (Spiel, Set, normierte Nummer) erkennt Karten-Kollisionen. Bei gleichem Primär-Schlüssel
  wird eine Karte an Ort und Stelle aktualisiert, auch bei anderem Set oder anderer Nummer; gehört
  die neue Identität schon einem anderen Druck, entsteht ein Kandidat „Dublette“.
  Ein neuer Primär-Schlüssel übernimmt bei gleicher Identität die bestehende Karten-ID nur mit Beleg
  eines Schlüssels einer anderen Quelle oder einer gültigen Paket-Zuordnung; ohne Beleg entsteht
  ein Kandidat. Bei anderer Identität wird eine neue Karte aufgenommen. Fremd belegte Zweit-Schlüssel
  bleiben beim bisherigen Besitzer; Preis-Schlüssel mit derselben Quelle und externen ID entfallen
  beim neuen Objekt, auch bei Updates. `ApplyResult.ambiguousKeys` nennt Quelle, externe ID, bisherigen
  Besitzer und aufgenommenes Objekt („Schlüssel mehrdeutig“). Auch ein Umnummern mit gleichzeitig
  neuer Primär-ID erscheint daher als „Schlüssel mehrdeutig“, wenn ein gemeinsamer Zweit-Schlüssel
  auf den bisherigen Druck zeigt. Das gilt auch für Zuordnungen aus einem `keyOnly`-Paket, dessen
  Besitzer lokal noch nicht angelegt ist. Sealed hat keine Druckidentität: ein vorhandener Schlüssel
  eines Sealed-Objekts desselben Spiels belegt dasselbe Produkt; ein neuer Primär-Schlüssel ersetzt
  dann den bisherigen, ohne zweites Objekt. Widersprüchliche Besitzer, belegte Primär-Schlüssel
  fremder Spiele/Objektarten und Karten-Dubletten bleiben Kandidaten. Für neue Sealed gilt die
  Hauptquelle, falls deren Schlüssel geliefert wird, sonst die Quelle seiner Produktliste/Kategorie;
  Teilabgleiche lösen auch über andere bekannte Schlüssel auf. Fehlende Quellen löschen keine Schlüssel; ausdrücklich widerrufene Zweitschlüssel des bisherigen Besitzers werden bei dessen erneutem Abgleich entfernt, der Primärschlüssel nie;
  fehlende Preis-Kombinationen aus Variante, Quelle und Feld bleiben erhalten. Gelieferte Kombinationen
  ersetzen nur ihre eigene externe ID. Sealed hat Preis-Schlüssel mit Variante `''`.
- Beim Anlegen prüfen Set und Objekt `catalog_package_key` (`active`/`former`, widerrufene Paare
  ausgeschlossen): eine eindeutige Primär-Zuordnung hat Vorrang vor fremden Zweit-Zuordnungen
  (wie oben). Belegte Ziel-IDs oder übrige widersprüchliche Zuordnungen werden Kandidaten.
  Die Paket-Tabellen samt Widerrufen, Zustand und Konflikten werden vom Einlesen und Bauer
  aus Teil 3a verwendet. `catalog_set_alias` ergänzt `catalog_alias`; `getItem`, `getSet` und `resolveCatalogId`
  folgen höchstens fünf Alias-Schritten, bei Zyklus/Überlänge `null`. Slugs enthalten Codes/Namen,
  keine lokalen IDs. Offene M3a-Kandidaten werden beim Start idempotent umgeschrieben; nicht eindeutig
  umschreibbare Kandidaten werden mit „Format M3a“ abgelehnt. Nach den Migrationen berichtigt
  `field-origin-upgrade.ts` außerdem idempotent die Herkunft aller Objekte: eigene Felder auf
  `packbinder`, `sourceKeys` nach `keys`; Inhalte, Schlüssel und Zeitstempel bleiben erhalten.
  `name_search` trägt englischen und deutschen Namen (`itemSearchText` in `records.ts`), auch beim Paketimport;
  `name-search-upgrade.ts` zieht ältere Paketimporte beim Start idempotent nach (nur Objekte mit deutschem Namen).
- `applyBatch` schreibt höchstens 500 Datensätze. Ein `ApplyRun` gilt über alle Stapel.
  `syncGame` bewertet vor dem Quellenabruf offene Karten-/Sealed-Kandidaten des Spiels mit „Zuordnung belegt“
  in 100er-Stapeln neu. Aufgenommene Objekte werden in derselben Transaktion `approved`, mit
  `decidedAt`, `itemId` und „automatisch nach Regeländerung“; erneute Läufe sind idempotent.
  Scheitert die Neubewertung aus anderem Grund, ersetzt dieser „Zuordnung belegt“; der Kandidat bleibt
  offen und wird beim nächsten Start nicht erneut angewandt.
  `syncGame` nutzt 100er-Stapel unter dieser Grenze, schreibt Set-Metadaten vor dem ersten Kartenstapel, meldet Vollständigkeit erst nach
  allen Karten und pausiert zwischen Transaktionen 50 ms für konkurrierende Konto-Schreiber.
  Bei einem Teilabgleich bleibt eine bestehende Sealed-Setzuordnung erhalten, wenn neue Stimmen fehlen.
  Pokémon bildet Sealed-Stimmen über alle angenommenen Karten-Schlüssel der Instanz, auch bei
  übersprungenen Sets: `LoaderContext.known.cardSets(source)` liest nach dem Flush die Schlüssel
  und die Set-Schlüssel der Hauptquelle. Der optionale Callback lässt reine Modul-Fixtures ohne DB zu;
  `syncGame` stellt ihn immer bereit. Eine wechselnde Refresh-Auswahl darf die Zuordnung nicht ändern.
  Einzelne schemawidrige Katalogdatensätze werden vor dem Stapel übersprungen und gezählt.
  Das Pokémon-Modul behandelt Karten-404 ebenso; übrige Karten, Sets und Sealed laufen weiter,
  das Set wird nach dem Durchlauf vollständig. 5xx, 429 und Netzfehler werden 4-mal mit Abstand wiederholt (2/10/30/90 s,
  `Retry-After` bis 300 s, weiterhin Quellen-Mindestabstand und sofortiger Abbruch per Signal).
  Einzelne unerreichbare Karten/Set-Details werden danach übersprungen: `skipped.unavailable`
  und `unavailableRecords` zählen Quelle, ID und Grund (`server`/`rate-limit`/`network`),
  betroffene bekannte Sets bleiben `partial` und werden im nächsten Lauf erneut geladen.
  Neue Pokémon-Sets ohne Details werden erst nach erfolgreicher Digital-Set-Prüfung aufgenommen. Listenfehler
  und 10 aufeinanderfolgende erschöpfte Abrufe derselben Quelle brechen den Lauf ab; ein
  erfolgreicher Abruf dieser Quelle setzt die Folge zurück. Der gemeinsame Helfer
  `src/core/catalog/fetch-record.ts` wird nur für einzelne Datensätze verwendet.
  Der Bau-Bericht enthält `skipped.unavailable` und `unavailableRecords` mit Spielkennung.
  Nach 50 übersprungenen unerreichbaren Datensätzen pro Quelle und Lauf stoppt nur diese Quelle
  geordnet; andere Quellen laufen weiter. Bekannte oder aus Listen vorgemerkte offene Sets bleiben
  `partial`. Lader melden Set-Listen und Set-Grenzen über `LoaderContext.budget`; der Kern zählt und
  verwaltet das gemeinsame Laufbudget quellen- und spielneutral.
- `pnpm build:worker` bündelt nach `.next/standalone/dist/worker/catalog-worker.mjs`;
  `pnpm build` baut App und Worker. `WORKER_DIR` zeigt im Betrieb auf den Ordner
  (Standard `<cwd>/dist/worker`, im Image `/app/dist/worker`). Der Produktionsbuild und
  `pnpm test:standalone` prüfen das Artefakt ohne Checkout-Abhängigkeiten; Docker führt beides aus.
- `catalog-sync` ist immer registriert; `CATALOG_UPDATE=false` sperrt Timer/Nachholen, nicht Admin-Läufe.
  Admin-Aufruf: `POST /api/admin/catalog/sync` mit `{ gameId }` nach dem Upload-Vertrag (Admin-Sitzung, `Origin` =
  `BASE_URL`, `x-packbinder-scope`, `application/json`, höchstens 1 KiB). `running` → 409, `stopping` und
  ausgeschöpftes SQLite-Timeout → 503, Quellenfehler → 502. Better Auths Adapter wandelt `SQLITE_BUSY`
  vor dessen Fehlerbehandlung in 503 um; der Auth-Route-Wrapper deckt direkte SQLite-Ausnahmen ab.
- `catalog-sync` (Paket und Quellen) läuft in derselben Worker-Queue wie `price-sync`, `collection-snapshot`, `price-delete`
  und `price-prune` (`workerQueue` in `src/core/jobs/queue.ts`): nie parallel, in der Reihenfolge der Anforderung; ein
  Admin-Abgleich wartet also einen laufenden Preisabruf ab. Beim Stopp startet nichts Wartendes mehr. Ein Job in der Queue
  wartet nie selbst auf einen anderen Job der Queue.
- Gesamtfrist: Ein Lauf von `catalog-sync` gibt jedem Spiel dieselbe Frist sechs Stunden, nachdem er in der Worker-Queue an der Reihe ist
  (`CATALOG_SYNC_DEADLINE_MS`, `runSyncInWorker(…, deadlineMs)`) ins Budget von `syncGame`; danach endet der Abgleich geordnet wie bei
  ausgeschöpftem Budget (offene Sets `partial`, Stopp `deadline` im Ergebnis). Test: `src/core/catalog/job.test.ts`.
- Kontrollierter Stopp: `scheduler.drain()` stoppt Timer, signalisiert Abbruch und wartet ohne Zeitlimit
  auf das tatsächliche Ende. Worker-Ergebnisse gelten erst nach `exit`; Runtime schließt dann DB und
  gibt zuletzt die Sperre frei. Ein Job, der Abbruch ignoriert, hält die Sperre bis zu seinem Ende.
- Lorcana (`modules/games/lorcana/`) lädt `files/current/{en,de}/allCards.json` von LorcanaJSON.
  Optionale Quellenfelder mit `null` gelten wie fehlend (etwa `releaseDate` eines Sets, `number` einer
  Karte); ein Set ohne Datum wird ohne Datum angelegt. Ein schemawidriges Set wird wie eine schemawidrige
  Karte übersprungen und über `ctx.log` als `invalid` gemeldet; seine Karten laufen nicht ein. Abbruch nur,
  wenn die Datei gar kein Katalog ist (kein `sets`/`cards`).
  Nummern erhalten Druckzusatz und Promo-Präfix, fehlende Nummern werden `ID<id>`. `foilTypes` mit
  `None` erlauben normal, andere Foil-Typen foil; Foil-only bleibt foil. Sealed-Sets werden über
  eindeutige Stimmen aus der Cardmarket-Singles-Liste zugeordnet.
  Recorder: `pnpm exec tsx scripts/record-fixture-lorcana.ts`; nur IDs echt, übrige Fixture-Werte
  künstlich (`Synthetic`-Namen einschließlich `baseName` und `version`, keine Kartentexte), je 30 Cardmarket-Einträge. Das Fixture-Gate
  erzwingt dies für JSON/TypeScript. LorcanaJSON gibt ausschließlich `keys` fürs Paket frei.
  Probe: `pnpm exec tsx scripts/probe.ts lorcana <setCode> /tmp/probe.json`.
- Magic (`modules/games/magic/`) lädt MTGJSON je Set, schließt Token-/Online-Sets aus und behandelt
  Windows-reservierte Set-Codes (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`) nur im
  Dateinamen mit angehängtem `_`; der Set-Schlüssel bleibt unverändert. Das Modul behandelt
  nur Seite `a` als Druck. Folgeseiten `b`–`e` werden übersprungen. Varianten und Preise stehen im Manifest;
  Sealed-Kategorien kommen aus der Cardmarket-Liste. Recorder:
  `pnpm exec tsx scripts/record-fixture-magic.ts` (fünf SetList-Einträge, KHM/NEO je fünf Karten und zwei
  Sealed-Produkte). Probe: `scripts/probe.ts magic <set> /tmp/probe.json`, einschließlich Worker-Heap
  und Prozess-`maxRSS` (RSS enthält den HTTP-Server; konservative Obergrenze für den Worker).
- Der Sealed-Lader `_sealed/create-sealed-module.ts` über `modules/sources/cardmarket/product-list.ts` liefert den Sealed-Teil von Riftbound
  ([Riftbound](#riftbound)) und das reine Sealed-Spiel Cardfight!! Vanguard ([Vanguard](#cardfight-vanguard)); One Piece und Digimon haben
  Karten und einen eigenen Sealed-Teil ([One Piece](#one-piece), [Digimon](#digimon)). Nur Kategorien der
  Positivliste werden aufgenommen; ungültige Produkte und ausgeschlossene Kategorien werden gezählt.
  Recorder: `pnpm exec tsx scripts/record-fixture-sealed.ts [spiel …]` (je 30 Produkte, Quellenabstand 1000 ms; Sealed von One Piece,
  Riftbound, Vanguard und Digimon, ohne Argument alle).
- Quellen-Stichprobe ohne Datenbank: `pnpm catalog:package probe --games <kommagetrennt>`;
  optional `--cache <Ordner>` (Standard `.catalog-data/probe-cache`). Jedes reale Modul
  deklariert `probeList` als eine Liste oder ein Array aller Listen, an denen ein Lauf abbricht,
  mit URL, Quelle und denselben Listen-/Datensatz-Schemata wie der Lader. Alle deklarierten
  Listen werden unabhängig geprüft, auch bei Fehlern in einer anderen Liste. Die optionale
  Methode `probeSamples(list, ctx)` erhält das Ergebnis der ersten Liste, wenn diese gültig
  ist, und wählt Einzelabrufe;
  `probeSampleSize` ist positiv ganzzahlig (Standard 3). Pokémon nimmt die letzten Einträge
  der chronologisch gelieferten Setliste, Magic die neuesten physischen Sets nach Datum.
  Bereits vollständig geladene Dateien werden mit allen Einträgen geprüft (Lorcana EN/DE,
  Cardmarket-Listen und die geprobten Magic-Setdateien). Ohne Methode werden nur die Listen
  geprüft; ohne Listenbeschreibung meldet der Befehl `unsupported`. Der Vertrags-Test verlangt
  Listenbeschreibungen für jedes registrierte Spiel-Modul; Probe-Tests folgen dieser Registrierung.
  `ctx.check` sammelt alle Schemafehler mit Pfaden und Abruffehler mit Spiel, Quelle und URL;
  eingebettete Prüfungen können einen `path` angeben.
  Normaler Abruf mit Cache, Quellenabstand und Wiederholungen; keine DB-Schreibvorgänge.
  Ausgabe JSON `{ valid, games, errors }`, Exit 1 bei Abweichungen, sonst 0.
- Quellen-Fixtures aufzeichnen: `pnpm exec tsx scripts/record-fixture-pokemon.ts` (seriell, Whitelists).
  Echter Ein-Set-Test: nach `pnpm build`, `pnpm exec tsx scripts/probe.ts pokemon base1 /tmp/probe.json`.
  Der Test nutzt einen temporären Quellfilter nur im Probeprozess und den normalen HTTP-/Worker-Weg;
  er ändert keine Produktivkonfiguration. Ein vierter Parameter kann eine gefüllte M3a-SQLite-Kopie sein;
  der Probelauf prüft dann gleiche IDs vor/nach Migration und nach erneutem Abgleich. Magic/Lorcana filtern ebenfalls auf ein Set,
  Cyberpunk, Yu-Gi-Oh!, One Piece, Digimon und Riftbound filtern ebenfalls auf ein Set; Vanguard lädt seine ganze Sealed-Liste (`vanguard list`). Der alte Pokémon-Befehl bleibt als Wrapper. Neue Tests verwenden Passwörter nur über `TEST_PASSWORD`.
- Bildverweise (Spec Bilder B1): Quellen-Module können `images` beschreiben; Loader liefern `imageRef` mit Herkunft der Quelle,
  `catalog_item.image_ref` speichert ihn, ins Paket nur nach `packageFields`. `catalog_set_import.details_version` unter
  `CATALOG_DETAILS_VERSION` lässt ein Set ganz nachladen, je Lauf höchstens zehn zusätzlich, bei Spielen mit `detailsUpgradePerRun` im Manifest bis zu 100 (Magic; neueste zuerst). Abruf, Speicher, Sealed-Rangfolge und Produktcache:
  [Bilder](bilder.md).

## Neues Spiel-Modul

Spec Modul-Vorlage (TCG-39); Anleitung für Beitragende in
[CONTRIBUTING](../../CONTRIBUTING.md#game-module). Beide Befehle liegen unter `scripts/`, der Kern bleibt neutral.

- `pnpm module:new <id> --sealed|--full --cardmarket <idGame> [--name-en <Name>] [--name-de <Name>]` (`scripts/module-new.ts`) schreibt
  `manifest.ts`, `loader.ts`, `fixtures/context.ts` und `loader.test.ts` und trägt das Modul in `modules/games/index.ts` ein
  (Import vor `import type { GameModule }`, Name am Ende der einzeiligen Liste). Er prüft alles vorher und ersetzt `index.ts` erst zum Schluss
  über eine temporäre Datei und `rename`; bei jedem Abbruch bleibt der Baum unverändert. Abgelehnt werden IDs gegen die Manifest-Regel,
  vorhandene Ordner, registrierte IDs, Exportnamen, die reserviert sind oder in `index.ts` oder den Vorlagen schon vorkommen, und eine
  umformatierte `index.ts` (die Meldung nennt beide Zeilen zum Eintragen von Hand). Sealed nutzt `createSealedModule`; `--full` lässt
  zwei markierte Lücken (Kartenquelle im Loader, die wirft, und ihr Eintrag in `probeList`).
- `scripts/record-fixture-sealed.ts <id>` nimmt bei einer ID außerhalb seiner festen Liste die Cardmarket-Nummer aus dem Manifest und
  verweigert ein Modul, dessen `fixtures/responses.json` Antworten anderer Quellen trägt.
- `pnpm module:check <id>` (`scripts/module-check.ts`, `checkModule`) prüft in Stufen und hält nach der ersten roten an, die alle ihre
  Fehler meldet: (1) Dateien, (2) Registrierung als Text in `index.ts`, (3) Manifest einzeln importiert, Zod-Issues mit Feldpfad aus dem
  `superRefine` von `game-manifest.ts`, ID gleich Ordnername, Kategorien nicht leer, (4) Loader-Export und `probeList` (`https://`, Schema;
  `kind: 'full'` braucht eine Liste außer der Cardmarket-Produktliste), (5) `checkContract` mit `fixtureContext()`; ein unbeantworteter
  Abruf wird zu `fixtures/responses.json: no answer for <url>`. Danach (6) Vitest über das Modul, `tests/contract`, `game-agnostic` und
  `fixture-content`. Form je Zeile `modules/games/<id>/<datei>: <feldpfad>: <meldung>`, ohne Zeilennummern.
- Jedes Modul hat `fixtures/context.ts` mit `fixtureContext(): LoaderContext` aus seinen aufgezeichneten Antworten; Modultest und
  `module:check` nutzen dieselbe Stelle. `tests/contract/game-modules.test.ts` fährt die Stufen 1–5 über alle registrierten Module.

## Karten eines Spiels (Spec Karten §1)

- Spiel-, Karten- und Produktseiten lesen ihre Kopfzahlen über `catalogGames(ctx, gameId)`:
  Die Begrenzung auf das Spiel gilt bereits vor den SQL-Aggregationen. Die Katalogübersicht nutzt
  `catalogGames(ctx)` für alle eingeschalteten Spiele; Ergebnis und Nutzertrennung bleiben gleich.

- `catalogGameCards(ctx, { gameId, setId?, sort: 'set' | 'name' | 'value', dir?, minValue?, filter, q, page, locale })` und `catalogCardSets(ctx, gameId)` in
  `src/core/catalog/repo/browse.ts`: alle sichtbaren Karten eines eingeschalteten Spiels mit Set (ID, Code, Namen), 50 je Seite. Suche trifft
  den Namen (wie `catalogCards`) oder genau die Nummer (`number_key`). „Set und Nummer“ sortiert in zwei Stufen: Anzahl je Set in der
  Reihenfolge der Spielseite (neueste zuerst), dann nur die Sets der Seite nach `pb_number_order`; danach werden erst die 50 IDs gewählt
  und dann ihre eigenen Zahlen gelesen. Größentest mit 100.000 Objekten: `src/core/catalog/catalog-browse-scale.test.ts`
  (Nachweis). Seite: [Oberfläche](oberflaeche.md#katalog-tcg-1-nachtrag-katalog-ansicht).
- Filter der Listen (Spec Katalog-Filter): `catalogGameCards` nimmt `rarity`, `catalogProducts` nimmt
  `setId` (`null` = ohne Set) und `category` (unbekannte Art wirkt nicht); die Kacheln `categories` bleiben die des ganzen Spiels. Auswahllisten: `catalogCardRarities(ctx, gameId, setId?)`
  (Text der Quelle, sortiert ohne Groß- und Kleinschreibung) und `catalogProductSets(ctx, gameId)` (`{ sets, withoutSet }`). `catalogProductSets` liest die Set-IDs der Produkte einmal: Die Indizes
  auf `set_id` gelten nur für Karten, ein `EXISTS` je Set läse jedes Mal das ganze Spiel.

## Sortierung, Richtung und Mindestwert (Spec TCG-27)

- `catalogCards`, `catalogGameCards` und `catalogProducts` nehmen `sort` (`number|name|value`, `set|name|value`, `date|name|value`), `dir`
  (`asc|desc`, Standard `DEFAULT_DIR`: Nummer, Name, Set aufsteigend, Datum und Wert absteigend) und `minValue` (Minor). Die andere Richtung
  dreht jeden Ausdruck um; Sets und Produkte ohne Datum bleiben am Ende. „Set und Nummer“ behält umgekehrt die zwei Stufen.
- Wert und Mindestwert: alle passenden IDs in SQL (bei Wert in Standardsortierung, sonst in der gewählten), dann **eine** Preis-Lesesitzung
  über `catalogSortValuesSync` (höchster angezeigter Preis in der ersten Kontowährung, Regeln von `catalogPrices`), stabil nach Wert geordnet bzw.
  auf Wert ≥ `minValue` gefiltert, dann die Seite; ohne Preis in beiden Richtungen am Ende bzw. beim Mindestwert heraus, nie als 0.
- Kopf ohne Liste: `catalogSetStats` (Kartenfortschritt eines Sets) und `catalogProductCategories` (Kacheln je Art) für Kopf und Filter, die
  vor der Liste erscheinen.
- Messung 100.000 Objekte bei Sammler: Set nach Wert 11 ms, Produkte 34 ms, Set und Nummer umgekehrt 20 ms (Grenze 150); alle Karten des
  Spiels nach Wert bzw. mit Mindestwert 840–910 ms bei 98.200 Karten (Grenze `scaled(1200)`, Entscheid Orchestrator; größtes echtes Spiel rund 42.000).

## Korrekturen (Spec Katalog korrigieren, Stufe 1)

- Regeln: Spec, Nachweis: Nachweis.
- Felder (§2): `nameEn` (Karten und Sealed, 1–200 Zeichen), `nameDe` (0–200, leer = kein deutscher Name), `number` (1–20), `rarity` (1–60, Auswahl aus
  `catalogCardRarities` oder Freitext) und `variant:<id>` (Wert `true`, nur Varianten des Manifests, die der Karte fehlen). Sealed nur den englischen
  Namen; das Set einer Karte nie (Umzug über `moves/` im Daten-Repo).
- Daten: `catalog_correction` (Instanzdaten ohne Urheber, Primärschlüssel Objekt und Feld) mit Quellbasis `source_value`/`source_origin`, also dem
  Wert und der Herkunft, die ohne Korrektur stünden; `catalog_correction_proposal` (Nutzerdaten, nicht im Export, je Konto, Objekt und Feld einer).
  Migration `0032_catalog_correction`, Vorversion `after-0031.sqlite`, Test `src/core/db/catalog-correction-migration.test.ts`.
- Anwenden nur über `src/core/catalog/corrections.ts`: `correctRecord` im Abgleich, `applyCorrections` an allen anderen Schreibwegen, `setCorrection`
  beim Bestätigen, `revertCorrection` beim Zurücknehmen. Herkunft des Feldes wird `packbinder`; `number` zieht `numberKey` und `slug` mit, die Namen
  `nameSearch`, beides wie in `applyRecord`. Ergänzte Varianten stehen hinter den übrigen, nach Feld sortiert.
- Abgleich (`applyRecord`): Die Korrekturen liegen auf dem Datensatz, sobald das Objekt über seine Schlüssel gefunden ist, vor Druckprüfung und
  Hash; vorher wird die Quellbasis auf den Wert der Quelle nachgeführt. Ein unveränderter Datensatz zählt `unchanged`.
  Bei einem unbekannten Primärschlüssel zählen die Karte an der Quellnummer und jede Karte desselben Sets, deren Nummernkorrektur diese
  Quellnummer als Quellbasis hat (`cardsWithSourceNumber`); der Beleg des Primärschlüsselwechsels wählt zwischen ihnen, ohne Beleg ein Kandidat „Dublette“. Eine neue Karte an
  der Quellnummer einer nummernkorrigierten Karte ist deshalb ein Kandidat; eine bestehende Karte darf die frei gewordene Nummer bekommen.
- Paketimport: `applyEntry` prüft die Identitätskollision mit der wirksamen Identität (Karte mit Quellbasis = Paketnummer gilt als dieselbe);
  jede Stapeltransaktion von `applyPackageMappings` wendet danach die Korrekturen ihrer Objekte an. Ein bewusst geleerter deutscher Name bleibt leer.
- Alias (`applyCatalogAlias`): Variantenprüfung der Posten und Übernahme der Wünsche rechnen mit den wirksamen Zielvarianten (Ziel plus alle
  Ergänzungen von Ziel und altem Objekt). Korrekturen ziehen ans Ziel, wo es für dasselbe Feld keine hat, mit der Quellbasis des Ziels; offene
  Vorschläge ziehen mit, ein doppelter desselben Kontos fällt weg. Eine dann belegte Nummer verwirft die übernommene Nummernkorrektur und steht
  als Konflikt `alias-correction-number` im Protokoll. Stillgelegte Objekte (`retireItem`) behalten ihre Korrekturen, offene Vorschläge schließen.
- Zurücknehmen stellt Quellwert und Quellherkunft sofort her; eine ergänzte Variante, die die Quelle inzwischen selbst führt (Quellbasis `true`),
  bleibt. Belegte Quellnummer `NUMBER_TAKEN`, ergänzte Variante mit Posten oder Wunsch
  `VARIANT_IN_USE` (beide lassen die Korrektur stehen). Vorschlagen, Bestätigen und Grenzen: [Bestand und Wert](bestand-wert.md#katalogkorrekturen-prüfen).
- Stufe 2 (Korrekturen ins Daten-Repo und mit dem Paket an andere Instanzen) braucht eine eigene Freigabe (Spec §8).

## Release-Kalender (Spec Funktionspaket §2)

- `catalogCalendar(ctx, { today, gameId? })` in `src/core/catalog/repo/browse.ts`: liest nur `catalog_set.release_date`, keine neuen Daten. „Demnächst“ ab `today` aufsteigend, „Zuletzt“ die 60 Tage davor absteigend;
  Sets ohne Datum, zusammengelegte Sets und abgeschaltete Spiele fehlen. `today` kommt von `today()` (Zeitzone der Instanz), der Vergleich läuft auf dem Text JJJJ-MM-TT. Sealed-Termine fehlen, die Seite sagt das. Kein Hinweisversand, kein iCal.
  Test: `src/core/catalog/calendar.test.ts`. Seite: [Oberfläche](oberflaeche.md#wunschliste-kalender-rückblick).


## Cyberpunk

`modules/games/cyberpunk/` lädt netdeck.gg in Seiten zu 60 Karten, je englischem Druck ein Objekt mit unveränderter Nummer und Seltenheit.
FR-Drucke werden über die Posten-Sprache am englischen Druck gesammelt. Unvollständige Seiten oder ungültige Datensätze schließen kein Set ab.
Die feste Expansionstabelle verbindet Cardmarket-Namen mit netdeck-Sets; unbekannte Expansionen bleiben ohne Zuordnung.
Gleich große Namensgruppen werden nach Produkt-ID und numerischer Drucknummer gepaart. Overrides gehen vor, `null` unterdrückt den Schlüssel.
Der Hash berücksichtigt auch die Preiszuordnung. Das Paket enthält von netdeck nur IDs; die Instanz lädt die Details selbst.
Sealed kommt ausschließlich aus vier positiven Kategorien, niemals aus „CPK Set“.

Recorder: `pnpm exec tsx scripts/record-fixture-cyberpunk.ts` (synthetische Inhalte).
Messung: `pnpm exec tsx scripts/measure-cyberpunk.ts <ausgabe.json>`.
Quellenprobe: `pnpm catalog:package probe --games cyberpunk`.
Ein Set im gebauten Worker: `pnpm exec tsx scripts/probe.ts cyberpunk welcometonightcityretail /tmp/probe.json`.
Nachweis und Abweichungen, insbesondere Alpha Kit, fehlende normale Preise und Grenzen späterer Korrekturen.

## One Piece

`modules/games/one-piece/` nimmt jede Cardmarket-Einzelkarte (`products_singles_18.json`) als eigenes Objekt auf, mit Cardmarket als
Primärquelle und Variante `normal`, Preisfeld `cardmarket/trend` (Spec One Piece mit Einzelkarten).
Sets haben dauerhaft `cardmarket/<idExpansion>` und den Code `CM<idExpansion>`. Die Nummer ist der Code am Ende des Namens
(`productCode`, `Roronoa Zoro (OP01-001)`, auch `Uta ( ST11-001)`); führt eine Expansion mehrere Produkte mit demselben Code, trägt jedes
`·<idProduct>` (`OP01-120·690368`), ohne Code gilt `CM<idProduct>` (DON!!). Der Name ist der Cardmarket-Name ohne den Code.

Die Seltenheit kommt aus punk-records (Quellen-Modul `punkrecords`, `english/index/cards_by_id.json`), über den Basiscode (`card_id` bis vor
`_`): gleiche Seltenheit aller Drucke gilt für jedes Produkt des Codes, verschiedene stehen offen mit Kandidaten (`? R / SP`), ein
unbekannter Wert bleibt offen (`?`), ohne Code oder ohne Druck in punk-records (Promo-Codes `P-…`) bleibt sie leer. Anzeige `L`, `C`, `UC`,
`R`, `SR`, `SEC`, `SP`, `TR`, `P`. Gelesen werden nur `card_id`, `pack_id`, `rarity` und die Pack-Titel aus `english/packs.json`; keine Namen,
Texte, Werte oder Bilder. Ohne punk-records scheitert der Lauf vor dem ersten Datensatz.

Set-Name (`setName`): 1. feste Tabelle `expansions.ts` mit Namen aus Cardmarkets Sealed-Liste (Herkunft `cardmarket`, geht ins Paket);
2. ohne Eintrag nur auf der Instanz der Pack-Titel aus punk-records, wenn mindestens 60 % der verschiedenen Codes der Expansion zu einem Pack
gehören und das zweithäufigste unter 90 % davon bleibt, mit `(Non-English)` am Ende, wenn alle Sealed-Produkte der Expansion so heißen
(Herkunft `punkrecords`); 3. sonst `Cardmarket <idExpansion>`. Ein Sealed-Produkt hängt nur an einem Set mit Tabellennamen. Der `detailHash`
eines Sets enthält Set-Name, Nummern, Namen und Seltenheiten, eine neue Seltenheit schreibt das Set neu.

Paket: Karten sind `keyOnly` (Nummer und Seltenheit haben keine paketfähige Herkunft) und tragen Cardmarket-Name, eigene Variante, Schlüssel
und Preisschlüssel; Sets mit Tabellennamen gehen mit Name und Code ins Paket, Sets nach Regel 2 nur mit Schlüsseln; Sealed bleibt mit seinen
Feldern. Der Hinweis von punk-records (`notice`, Bandai-Rechte) steht in der Fußzeile der Katalog-Seiten, solange One Piece eingeschaltet ist.
Varianten (Parallel, Manga, SP, Reprint) folgen in Stufe 2 mit einer Zuordnungsdatei.

Recorder: `pnpm exec tsx scripts/record-fixture-one-piece.ts` (`fixtures/cards.json`, nur echte IDs und Codes, Namen synthetisch).
Messung: `pnpm exec tsx scripts/measure-one-piece.ts <ausgabe.json>`.
Quellenprobe: `pnpm catalog:package probe --games one-piece`.
Ein Set im gebauten Worker: `pnpm exec tsx scripts/probe.ts one-piece 5229 /tmp/probe.json` (`idExpansion`).
Nachweis mit Messung und Abweichungen.

## Digimon

`modules/games/digimon/` arbeitet wie One Piece (Spec Digimon und Vanguard):
jede Cardmarket-Einzelkarte (`products_singles_17.json`) ist ein Objekt mit Variante `normal` und Preisfeld `cardmarket/trend`, Sets haben
`cardmarket/<idExpansion>` und den Code `CM<idExpansion>`. Die Nummer ist der Code am Ende des Namens (`productCode`, Muster
`([A-Z0-9]{1,6}-\d{2,3})`, z. B. `BT1-010`, `P-021`, `LM-35`); mehrere Produkte je Code und Expansion tragen `·<idProduct>`, ohne Code
(Tokens) gilt `CM<idProduct>`. Eigenes Modul ohne gemeinsamen Code mit One Piece.

Seltenheit und Set-Namen kommen aus der API von digimoncard.io (Quellen-Modul `digimoncardio`, ein Abruf
`api-public/search?series=Digimon%20Card%20Game` je Lauf, ein Eintrag je Code). Gelesen werden nur `id`, `rarity` und `set_name`. Die
Seltenheit gilt in Großbuchstaben (`C`, `U`, `R`, `SR`, `SEC`, `P`, `UR`); `Unknown`, ein Code ohne API-Eintrag und ein unbekannter Wert
stehen offen als `?` ohne Kandidaten, ohne Code bleibt sie leer. Ohne API scheitert der Lauf vor dem ersten Datensatz.

Set-Name (`setName`): 1. Tabelle `expansions.ts` mit Namen aus Cardmarkets Sealed-Liste (Herkunft `cardmarket`, geht ins Paket); 2. nur auf
der Instanz der `set_name`, der bei mindestens 60 % der verschiedenen Codes der Expansion steht (ein Code in mehreren Sets stimmt für jedes),
wenn der zweithäufigste unter 90 % davon bleibt (Herkunft `digimoncardio`); 3. sonst `Cardmarket <idExpansion>`. Sealed (`Digimon Booster`,
`Booster Boxes`, `Starter Decks`, `Promo Products`; nicht `Lots`) hängt nur an einem Set mit Tabellennamen. Der `detailHash` enthält
Set-Name, Nummern, Namen und Seltenheiten.

Paket wie One Piece: Karten `keyOnly` mit Cardmarket-Name und eigener Variante, Sets nach Regel 2 nur mit Schlüsseln, kein Feld mit Herkunft
`digimoncardio`. Der Hinweis von digimoncard.io (`notice`, Bandai-Rechte) steht in der Fußzeile, solange Digimon eingeschaltet ist.

Recorder: `pnpm exec tsx scripts/record-fixture-digimon.ts` (`fixtures/cards.json`, echte IDs, Codes und Seltenheiten, Namen synthetisch).
Messung (mit Vanguard): `pnpm exec tsx scripts/measure-digimon.ts <ausgabe.json>`.
Quellenprobe: `pnpm catalog:package probe --games digimon,vanguard`.
Ein Set im gebauten Worker: `pnpm exec tsx scripts/probe.ts digimon 4990 /tmp/probe.json` (`idExpansion`).
Nachweis mit Messung und Abweichungen.

## Cardfight!! Vanguard

`modules/games/vanguard/` ist ein reines Sealed-Spiel über `_sealed/create-sealed-module.ts` (Cardmarket `idGame` 8): `Cardfight!! Vanguard
Booster`, `Booster Box`, `Trial Deck`, `Start Decks`, `Legend Decks` und `Decksets`; zusammengestellte Kartensätze (`CFV Set`) und Lots nicht.
Keine Einzelkarten, denn Cardmarket-Namen tragen dort keinen Kartencode. Sprachen `en` und `ja`.

## Riftbound

`modules/games/riftbound/` lädt die offizielle Kartengalerie von Riot Games (Quellen-Modul `riotgallery`) in Seiten zu 2.000 Drucken (kleinere
Seiten wiederholen und überspringen Drucke), je Druck ein
Objekt mit Variante `normal`. Set-Schlüssel `riotgallery/<OGN|SFD|UNL|VEN|RAD|OGS>`, Nummer aus `publicCode` ohne `/Gesamt` (`OGN-030`,
`OGN-030a`, `OGN-301*`, `RAD-R01a`), Seltenheit als Galerie-Bezeichnung. Gelesen werden nur Kennung, Name, Untertitel, Tags, Kartentyp, Set,
Seltenheit und Code; keine Bilder, Texte oder Werte. Die Galerie liefert dauerhaft weniger Drucke als `totalItems` meldet und sagt nicht,
welche fehlen. Bei einer solchen Lücke ordnet der Loader automatisch nur normale Drucke zu (`isNormalPrint`: Nummer ohne `a` und ohne `*`)
und schließt kein Set ab; ein ungültiger Druck, eine leere Seite oder eine wechselnde Gesamtzahl sperren alle automatischen Zuordnungen.
Bestehende Schlüssel bleiben. Restrisiko und Messung: Nachweis.

Zuordnung zu Cardmarket (`products_singles_22.json`): feste Tabelle `expansions.ts` für die sechs Haupt-Expansionen, Name
`Name, Untertitel`, bei Legenden (`cardType` `legend`) `Tag, Name`, Rückfall auf den Namen; Vergleich nach NFKC mit vereinheitlichten
Bindestrichen, Apostrophen und Groß-/Kleinschreibung. Gruppen und Eindeutigkeit gelten über alle Drucke und Produkte, vor den Overrides.
Automatisch zugeordnet wird nur ein (Set, Name) mit genau einem Druck und genau einem Produkt, das kein Override berührt; eine
Mehrfachgruppe nur über Overrides, nie nach Reihenfolge oder Preis. Jeder Druck einer Mehrfachgruppe entzieht über `withdrawnKeys` die
Produkte der Gruppe, die er nicht per Override hält, damit ein früherer Treffer samt Preis verschwindet. Overrides in `cardmarket-overrides.json`
(`{ "<idProduct>": "<galerie-id>" | null }`) gehen vor, nur mit Beleg im Nachweis: manuell geprüfte Cardmarket-Seite oder CardTrader im Wartungswerkzeug mit zweiter Quelle (TCGCSV-Nummer über tcg_player_id; fehlt sie, striktes Preisniveau normal < Sonderdruck). Jeder vorhandene Preis- oder Nummernwiderspruch sperrt den Kandidaten. Ein Override setzt an jede andere
Karte `withdrawnKeys` mit dem Produkt; der Abgleich (`apply.ts`) entfernt diese Schlüssel samt Preisschlüsseln, nie den Primärschlüssel.
Override-Ziele kommen zuletzt, damit ein Umhängen in einem Lauf gelingt. Im Register braucht ein falscher Schlüssel weiter einen
Widerruf in `revocations/riftbound.jsonl` des Daten-Repos (wie bei Yu-Gi-Oh!). Preise `trend`, Rückfall `trend-foil`.
Sealed kommt unverändert über `_sealed/create-sealed-module.ts`, ohne Set; bestehende IDs bleiben.

Paket: Karten und Sets nur mit Schlüsseln (`riotgallery` gibt nur `keys` weiter), Sealed mit Cardmarket-Namen und Kategorie (`keyOnly`
je Objekt, [Paket](paket.md)). Der Pflichthinweis von Riot (`notice` am Quellen-Modul) steht in der Fußzeile jeder Katalog-Seite, solange
Riftbound eingeschaltet ist (`sourceNotices` in `src/core/catalog/read.ts`).

Wartungswerkzeug: `pnpm map:riftbound --cardtrader --work <Ordner außerhalb des Repos>`.
Token nur aus `CARDTRADER_TOKEN` in der Umgebung, feste Endpunkte, keine Weiterleitung, mindestens 250 ms Abstand.
Cache nach Tag ausschließlich außerhalb des Repos; atomare Ausgabe erst nach vollständiger Prüfung.
Bestehende Overrides (auch null), automatische Treffer und doppelte Ansprüche werden geschützt; Widersprüche bei geschützten Alttreffern werden separat gemeldet.
CardTrader-Name (Untertitel-Trenner vereinheitlicht), Expansion und Nummer müssen zur Galerie-Gruppe passen.
Der Cardmarket-Link stammt nur aus CardTrader; TCGCSV bestätigt die Drucknummer. Namen, Preisniveau (positiver trend, sonst trend-foil) und Produktreihenfolge prüfen den Link zusätzlich. Abweichende Produktreihenfolge braucht entsprechende positive Preisstütze; übernummerierte und SP-Drucke sind Sonderdrucke. Vorhandene Overrides werden gegen neue Preis-/Reihenfolgensperren erneut geprüft und bei deren Verstoß entfernt.
Belege und Ablehnungen: measurement.json im Arbeitsordner; im Repo ausschließlich belegte ID-Paare.
App und Paketbau rufen CardTrader nicht auf; Yu-Gi-Oh! bleibt bei der bisherigen Messung.

Recorder: `pnpm exec tsx scripts/record-fixture-riftbound.ts` (`fixtures/cards.json`, nur echte IDs, Namen synthetisch).
Messung: `pnpm exec tsx scripts/measure-riftbound.ts <ausgabe.json>`.
Quellenprobe: `pnpm catalog:package probe --games riftbound`.
Ein Set im gebauten Worker: `pnpm exec tsx scripts/probe.ts riftbound OGN /tmp/probe.json`.
Nachweis mit Messung und Abweichungen.

## Yu-Gi-Oh!

`modules/games/yugioh/` nimmt jede Cardmarket-Einzelkarte als eigenes Objekt auf, mit Cardmarket als Primärquelle.
Sets haben dauerhaft `CM<idExpansion>`. YGOPRODeck ergänzt Set-Code, Seltenheit und erstes Bild bei eindeutigem Namensfund.
Die einzige Variante ist `normal`, Preisfeld `cardmarket/trend`. Sieben Sealed-Kategorien sind zugelassen; Lot und Tickets bleiben draußen.

Die Regeln stehen in der Spec: Datei vor eindeutigem Druck,
danach Ausschluss des letzten Drucks. Offene Nummern tragen `CM<idProduct>`. Ohne Seltenheitsbeleg steht `?` mit höchstens drei bekannten Seltenheitskandidaten.
Mehrere Seltenheiten derselben Nummer erhalten `·<rarityCode>`; eine spätere belegte Nummer behält bei gleichem Primärschlüssel die bestehende Objekt-ID, nur die Nummer ändert sich.
Ein YGOPRODeck-Druckschlüssel wird nur bei genau einem Cardmarket-Besitzer ausgegeben; bei mehreren Besitzern bleiben die Cardmarket-Schlüssel und Preise erhalten. Der Hash enthält Kartendaten, Zuordnung und diese Eindeutigkeit. Vollständige unveränderte Sets werden bis auf die Refresh-Auswahl übersprungen.

Feste Zuordnungen stehen zeilenweise in `mapping/prints.jsonl`, die Prüfliste in `mapping/review.jsonl`.
Die Druckzuordnung mit `via: manual` wird nie automatisch überschrieben; ein Preisbeleg darf `priceRarity` ergänzen; `setCode: null` mit `via: manual` hält einen Druck ausdrücklich offen.
`setCode: null` mit `via: price` schreibt das Werkzeug für Preisbelege ohne eindeutigen Druck (`set-code-ambiguous`, `print-ambiguous`); auch diese Drucke bleiben offen.
Eindeutigkeit (Regel 1) und Ausschluss (Regel 2) vergeben nur Drucke mit dem Präfix der Expansionsentscheidung; die Messung zählt Widersprüche (`printPrefixContradictions`, muss 0 sein).
Ein veralteter Eintrag wird gemeldet und der Loader versucht seine normalen Regeln. Automatische Drucke gelten nur im belegten Set; manuelle Korrekturen behalten Vorrang.
Die Namensüberlappung muss mindestens 60 % erreichen, der zweitbeste Treffer unter 90 % des besten bleiben.
Statische Expansionszeilen enthalten Cardmarket-Name, gewähltes YGOPRODeck-Set oder `null` und Preispräfix. Bei unklarer Überlappung entscheidet eine strikte Mehrheit der Preisbelege und genau ein Set mit diesem Präfix.
Die Namenszuordnung braucht mindestens einen centgenauen Preisbeleg derselben Expansion mit passendem vollständigem Präfix und keinen widersprechenden Beleg. Ohne diese Bestätigung bleiben Nummer und Seltenheit offen; es gibt keinen Loader-Rückfall auf Namensüberlappung.
Sealed-Namen derselben Expansion mit `Japanese`, `Asian`, `Korean` oder `OCG` sperren die Druckzuordnung auch bei Bestätigung und vorhandenen manuellen Zeilen. Quelle bleibt die vorhandene Cardmarket-Liste.
Präfix-Widersprüche stehen als `expansion-prefix-conflict`, fehlende Bestätigung als `expansion-unconfirmed`, regionale Sealed-Treffer als `expansion-regional-sealed` auf der Prüfliste.
Die Seltenheit aus einem centgenauen Preisbeleg (`priceRarity` in der Datei) hat Vorrang vor `cardinfo.php`, auch bei noch offener Nummer.
Ohne Preisbeleg gelten nur die 25 festen Bezeichnungen in `rarities.ts`, einmal aus Werten mit mindestens 50 Vorkommen im Snapshot vom 14.11. abgeleitet; `New`, leere/unbekannte Werte und reine Zahlen bleiben offen.
Neue unbekannte Werte erscheinen als `unknown-rarity`, Abweichungen zwischen Preisbeleg und Rohdaten als `rarity-conflict` mit beiden Bezeichnungen auf der Prüfliste. Die rohe Druckidentität samt Seltenheitscode bleibt erhalten.
Der Worker liest die Datei zeilenweise; `build:worker` und der Test-Worker kopieren sie neben das Bündel nach `mapping/prints.jsonl`.
Im Paket stehen Cardmarket-Namen und Schlüssel; YGOPRODeck gibt nur Schlüssel weiter. Nummern, Seltenheiten und Bildverweise werden lokal ergänzt.
Auch offene Ersatznummern werden wegen ihrer Cardmarket-Herkunft nicht weitergegeben.

### Werkzeug

`pnpm map:yugioh --work <Arbeitsordner außerhalb des Repos>` prüft alle Kartennamen über den undokumentierten Preisabgleich, damit auch einzelne Produkte die Präfix-Gegenprobe erreichen.
Es vergleicht centgenau mit bis zu drei gespeicherten Tages-Guides, nur bei einem eindeutigen Produkt und einem vollständigen Druck.
Null und fehlende Preise sind kein Beleg. Mehrere Produkt- oder Drucktreffer sowie Widersprüche bleiben auf der Prüfliste, ohne Preise.
Die Antworten gelten nur am Messtag. Bei einem frischen Arbeitsordner fehlen die vorherigen Tages-Guides; sie werden nicht erfunden.

Abrufe laufen seriell, höchstens einer pro Sekunde, mit Packbinder-Kennung und JSON-Accept, 20 Sekunden Frist und höchstens drei Versuchen.
403 oder 429 brechen mit Zwischenstand ab. Rohantworten und Tages-Guides bleiben im Arbeitsordner, nur die Zuordnung und Prüfliste im Repo.
Fortschritt und Zusammenfassung enthalten nur Anzahlen.
Mit `--cached-day YYYY-MM-DD` werden ausschließlich die gespeicherten Katalogdaten, Tages-Guides und Preisantworten ausgewertet; ein fehlender Cache-Eintrag bricht ohne Netzabruf ab. Die Messung unterstützt entsprechend `--cached`. Damit ist eine historische Neumessung ohne neue Preis-Anfragen möglich.
Der App-Loader ruft diesen Preisabgleich niemals auf.

`pnpm map:yugioh --cardtrader --work <Arbeitsordner außerhalb des Repos> --cached-day YYYY-MM-DD`
misst CardTrader gegen die gespeicherte Stufe-1-Eingabe, den Guide und die Preisantworten dieses Tages.
Nur CardTrader wird dabei über das Netz geladen: Expansionen von Spiel 4 und deren Blueprints, seriell mit mindestens
250 ms Abstand (höchstens 4 Starts/s), ohne Weiterleitungen und mit 180 Sekunden Frist. `CARDTRADER_TOKEN` kommt
nur aus der Prozessumgebung. Fehlende gespeicherte Stufe-1-Antworten brechen ab; es gibt keinen Preisabruf.
Erfolgreiche CardTrader-Antworten liegen unter `<Arbeitsordner>/cardtrader/<Abrufdatum>/` und werden am selben Tag
wiederverwendet. Die Konsole und `measurement.json` enthalten nur Anzahlen; `review.jsonl` mit Grund
`cardtrader-conflict` bleibt ebenfalls dort. Die beiden Zuordnungsdateien im Repo werden nicht geschrieben.
Der Arbeitsordner wird gegen den realen Repo-Pfad geprüft, einschließlich Symlinks.

Nummernvergleich: Expansionscode plus Sammlernummer, ohne europäische Sprachmarker im YGOPRODeck-Code.
Seltenheiten werden ohne Interpunktion und mit vereinheitlichtem `Collectors Rare`/`Collector's Rare` verglichen.
Eine mögliche Lösung braucht genau eine vollständige Identität pro Cardmarket-ID, denselben normalisierten Kartennamen
und darf einer bereits bekannten Seltenheit nicht widersprechen. Das ist eine hypothetische Abdeckung, kein regionaler
Drucknachweis. Konflikte der Altsets werden anhand gespeicherter Cardmarket-Produktpfade nach V.1/V.2 klassifiziert;
fehlende Pfade bleiben unklassifiziert. Grundzeilen und Special Editions werden separat gezählt.
Die reproduzierbare 20er-Ziehung sortiert SHA-256 über `TCG-9-CardTrader-2026-11-19-` plus Produkt-ID.
Sie zählt Preisbelege (Präfix und Seltenheit) getrennt von vollständigen Nummerntreffern im gespeicherten cardinfo.
CardTrader ist kein Quellen-Modul; App, Loader und Paketbau importieren den Messcode nicht. Seine Zuordnungen werden nicht
übernommen (Entscheid Oliver 19.11.2026), die Messung bleibt Werkzeug.
Messung und Grenzen.

### Gespeicherte Drucke korrigieren

Ein Weglassen allein erhält alte Quellenschlüssel. Die Korrektur setzt einen angewendeten Register-Widerruf voraus.
Bei zwei vertauschten Drucken zuerst beide Produkte mit zwei `manual`-Zeilen und `setCode: null` auf ihre CM-Ersatznummern setzen
und die falschen Schlüssel im Daten-Repo unter `revocations/yugioh.jsonl` widerrufen. Nach dem nächsten Katalog-Lauf stehen die Nummern frei
und die widerrufenen alten Schlüssel sind entfernt. Danach die beiden richtigen Drucke eintragen und erneut abgleichen.
Der Test in `loader.test.ts` belegt dies mit `syncGame`, stabilen IDs und ohne Kandidaten. Das Paketformat bleibt unverändert.

Recorder: `pnpm exec tsx scripts/record-fixture-yugioh.ts` (synthetische Namen und Preise, keine Kartentexte).
Messung: `pnpm exec tsx scripts/measure-yugioh.ts <ausgabe.json> <Arbeitsordner>`.
Quellenprobe: `pnpm catalog:package probe --games yugioh`.
Ein Set im gebauten Worker: `pnpm exec tsx scripts/probe.ts yugioh <idExpansion> <ausgabe.json>`.
Nachweis.

### Pokémon-Produkte: USD-Schlüssel

Pokémon-Sealed nutzt zusätzlich zu Cardmarket eindeutige TCGplayer-Zuordnungen. Der Loader ergänzt
`<productId>:Normal` als `tcgcsv`/`marketPrice` mit Herkunft `packbinder`. Ohne Zuordnung bleibt der
USD-Schlüssel aus; ein Quellenlauf ohne lokale Zuordnung erhält vorhandene Paketschlüssel. Kein Namensabgleich.
Die Schlüssel dürfen im Paket stehen, Preiswerte bleiben außerhalb. Die App muss die neue Sealed-Preisregel
kennen, bevor sie ein solches Paket bekommt. Der Paketimport speichert den Schlüssel auch mit der alten Regel; ein direkter Quellenrecord mit dem zusätzlichen Schlüssel wird von der alten Regel abgelehnt.
USD gilt wie bei Magic nur für englische Posten und bei eingeschalteter Quelle. Fehlender Marktpreis bleibt leer.
