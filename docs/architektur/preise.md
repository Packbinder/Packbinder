# Preise: Preisdateien je Spiel, Preis-Repository-Schicht, Ausreißer und Profile

Grundlage: Spec Preise §2, §4, §5, Plan
Teil 1 bis 4 (Teil 3: Queue, Bootstrap, Assistent; Teil 4: USD über TCGCSV, Währungen).

## Ablage und Schichten

- `DATA_DIR/prices/<spiel>.sqlite`, eine Datei je Spiel, WAL, `busy_timeout=5000`, Schemaversion in `meta`
  (`PRICES_SCHEMA_VERSION` = 4). Tabellen nach Spec §4.3: Reihen (Quelle, ID, Feld, `currency`) einmal in `price_series`,
  alle Verlaufs- und Zustandstabellen über `series_id` und eine Tageszahl (Tage seit 1970-01-01, Umrechnung nur in
  `src/core/db/prices/day.ts`); die Währung einer Reihe ist die ihrer Quelle (`sourceCurrency(source)`, Vertrag `currency`). `price_admitted` enthält nur Abweichungen vom Rohwert.
  `import_stage` hat zusätzlich `history` (0 = Referenzfeld, nur `price_current`) und `series_id` (in der Übernahme
  aufgelöst). Version 2 und 3 baut der Schreiber an Ort und Stelle um (unten), ältere gehen in Quarantäne und werden neu aufgebaut.
  Version 4 (Archiv-Import, unten): `import_run.archive` (0 eigener Abruf, 1 Archivtag) und `price_archive` je Quelle; Leser öffnen
  Version 3 weiter, sie brauchen beides nicht.
- Tests lesen die Tabellen über lesbare TEMP-Sichten (`tests/helpers/price-file.ts`: `v_value`, `v_current`, `v_coverage`,
  `v_admitted`, `v_suspect`).
- **Direktes SQL auf Preisdateien nur unter `src/core/db/prices/`**: `file.ts` (Öffnen, Schema, Prüfung, Quarantäne),
  `files.ts` (Lesestellen der App), `import.ts`, `read.ts`, `migrate.ts`, `archive.ts` (Archiv-Import).
- **`src/core/pricing/store/`** orchestriert ohne eigenes SQL: `files.ts` (Öffnen für den Import samt Quarantäne,
  Signal Worker ↔ App), `import.ts`, `read.ts`, `migrate.ts` (Umzug), `markers.ts` (Marker in `instance_meta`),
  `legacy.ts` (Altadapter `price_point`).
- Hauptdatei: `price_fetch` bleibt Protokoll und Anzeige; maßgeblich ist `import_run` in der Preisdatei.

## Lesen (für Verbraucher)

```ts
import { withPriceRead, type PriceRead, type SeriesKey, type PriceAtDay } from '@/core/pricing/store/read';

withPriceRead<T>(main: Db, opts: { day: string; maxAgeDays: number }, fn: (read: PriceRead) => T): T
// read.admitted(key: SeriesKey): PriceAtDay   – für Summen (Bestandswert, Tagesstand)
// read.raw(key: SeriesKey): PriceAtDay        – für die Anzeige eines Einzelwerts (Katalog, Posten)
// read.current(key: SeriesKey): PriceAtDay    – price_current, nur am jüngsten ok-Stand (Referenzen, Sammler); nie für Summen
// read.history(key: SeriesKey): PriceHistory  – { periods: {from, to|null}[], points: {day, minor|null}[], suspects: {day, minor, state}[] }
type SeriesKey = { gameId: string; source: string; externalId: string; field: string };   // Währung = die der Quelle
type PriceAtDay = { minor: number | null; priceDay: string | null; hints: PriceHint[]; held?: true };
```

- `fn` ist **synchron** und darf in einer laufenden Transaktion der Hauptdatei laufen (`collectionTransaction`).
- Je beteiligter Preisdatei genau **eine Lesetransaktion**, begonnen beim ersten Zugriff, beendet nach `fn`. Ein Import,
  der zwischendurch veröffentlicht, mischt sich nie in dieselbe Summe. Geschachtelte Aufrufe teilen die äußere.
- Weiche je Spiel: ohne Umzug (`pricesMigrated(main, gameId)` falsch) liest dieselbe Schnittstelle über den
  **Altadapter** aus `price_point` mit dem alten Verhalten. Verbraucher brauchen keine eigene Unterscheidung.
- Auswertung Tag D (Spec §4.4): maßgeblich ist der Abruf **genau von D**. `ok` → Stand D; `off` → kein Wert, `source-off`;
  `error` oder kein Abruf an D → jüngster `ok`-Tag k mit D − k ≤ `PRICE_MAX_AGE_DAYS`, sonst `stale`, auch wenn dazwischen
  ein Tag `off` lag (ob die Quelle heute eingeschaltet ist, prüft der Aufrufer). `fetch-failed` bei `error` und bei einem
  gescheiterten Wiederholungsabruf nach `ok` (`import_run.error_code`). Danach Wert im Zeitraum aus `price_coverage`.
- Fehlende oder unlesbare Datei: kein Wert, kein Abbruch. Ein Lesefehler nach dem Öffnen (`SQLITE_CORRUPT`,
  `SQLITE_NOTADB`, fehlende Tabelle oder Spalte, `isUnreadablePriceFile`) schließt die Verbindung, markiert das Spiel
  (`priceFiles(dir).markBroken`, Health `broken`) und liefert für den Rest der Berechnung keinen Marktpreis dieses Spiels;
  gelesen wird erst wieder nach der Übernahme durch den Worker (`reacquire`). `SQLITE_BUSY` und andere Betriebsfehler
  werfen weiter.

**Verbraucher** lesen je Berechnung in **einer** Sitzung (`withPriceContext` in `src/core/pricing/value.ts`):
`collectionValueSync` mit `read.admitted` (damit auch `collectionValue`, die Sortierung nach Wert und Differenz in
`collection/repo/list.ts` und der Tagesstand je Konto in `snapshotAll`) und `catalogPrices` mit `read.raw` für eigene
Kombinationen und `read.current` für fremde bei Sammler und Pro (Einzelwert; in Teil 1 gleich, ab Teil 2 profilabhängig). Der
Sortierwert der Katalog-Listen `catalogSortValuesSync` (Spec TCG-27) läuft über denselben Weg wie `catalogPrices` (`eachCatalogPrice`) und
gibt je Objekt den höchsten Preis einer Währung; für viele Objekte liest er Preis-Schlüssel gebündelt (bei Hobby nur die eigener Objekte) und
fremde aktuelle Preise je (Quelle, Feld) über `read.currentMany` (gleiche Werte wie `read.current`, ab 5.000 IDs ein Lauf über die Reihen). Der
Summenmodus `admittedCatalogUnitsSync` (Kosten bis vollständig) liest `read.current` nur zusammen mit `decideOutlier` über die
Referenzen desselben Abrufs, also den zugelassenen Wert des jüngsten Stands ([Bestand und Wert](bestand-wert.md)); `read.current` allein bleibt für Summen tabu. Die Addon-API `pricePoints` (`src/core/addons/repo/data.ts`) liest je eigener
(Objekt, Variante) über `itemPriceHistory`, also mit derselben Sichtbarkeit wie der Verlauf. `entryProductLinks` liest keine Preise. `marketPrice(db, key, maxAgeDays)` in
`src/core/pricing/import.ts` bleibt als Einzelabfrage (eine Lesetransaktion je Aufruf) für Tests und Skripte. Nachweis:
`src/core/pricing/read-session.test.ts` (ein Import committet zwischen zwei Reihen derselben Berechnung; die Summe bleibt
beim alten Stand).

Achtung: Die Preisdatei speichert nur **Änderungen**; ein Punkt gilt bis zur nächsten Zeile innerhalb seines Zeitraums.
`minor: null` heißt „ab hier kein Marktpreis“. Wer tägliche Punkte braucht, rechnet sie aus `periods` und den
`ok`-Tagen. Die Addon-API liefert diese Änderungspunkte ([Addons](addons-export.md)).

- **Gate `tests/gates/price-point.test.ts`:** `price_point` (Drizzle `pricePoint` oder SQL-Text) nur in `store/legacy.ts`,
  `store/migrate.ts` und `src/core/db/prices/migrate.ts`, dazu Schema und Instanzregister ohne Zugriff; geprüft werden
  `src/`, `scripts/` und `modules/` ohne Tests.
- **E2E-Preise:** `seedE2EPrices` (`src/core/pricing/e2e-prices.ts`, Schlüssel und `price_fetch` über die Instanz-Schicht
  `src/core/userdata/instance/e2e-seed.ts`) schreibt je Tag über `beginImport`/`commit`
  bzw. `recordImportFailure` in die Preisdatei und setzt den Marker des Spiels; ausgeführt im Worker (Aufgabe
  `e2e-prices`, ohne `E2E_SEED=1` abgelehnt), angestoßen von `src/core/e2e-seed.ts`. Der Abruf des heutigen Tages gilt in der
  Preisdatei als am Ende des Folgetags veröffentlicht (`published_at`): Posten legen E2E-Tests erst nach dem Seed an, und ein
  Marktwert gilt erst ab dem ersten ok-Abruf nach dem Besitzbeginn; so hängt das Ergebnis nicht von der Uhrzeit des Laufs ab.
- **`scripts/probe-prices.ts`:** `storedPoints` ist `syncPrices(...).sources[x].stored`.

## Schreiben (Worker)

```ts
import { openForImport } from '@/core/pricing/store/files';
import { beginImport, recordImportFailure, priceMinor, type ScopeEntry } from '@/core/pricing/store/import';

const { db: file, quarantined } = await openForImport(pricesDir, gameId, { files }); // beschädigt → Quarantäne + Neubau
const job = beginImport(file, { source, scope });   // Umfang vorab mit NULL im Staging
for await (const row of guide) job.add(row.externalId, row.fields);   // gepuffert, kleine Transaktionen
job.commit({ day, now, dataCreatedAt });             // eine synchrone Übernahme → { stored, changed, opened, closed }
recordImportFailure(file, { source, day, now, status: 'error' | 'off', error });
```

- Nur bei Änderung (NULL eingeschlossen), Anfangspunkt und Zeitraum bei Eintritt, Zeitraum geschlossen bei Austritt.
  `price_admitted` nur bei Abweichung (Ausreißer, unten). Referenzfelder (`history: false`) nur in `price_current`.
- `syncPrices` veröffentlicht einen leeren Umfang als `error` mit `PRICE_SCOPE_EMPTY`, bevor es die Quelle abruft
  oder einen alten Versionsmarker als unverändert übernimmt. Ein Guide ohne passende ID/Feld-Kombination im Umfang
  scheitert vor der Übernahme mit `PRICE_SCOPE_UNMATCHED`. Beide Fehler stehen in `import_run.error_code` und
  `price_fetch.last_error`; der Admin sieht den Fehlerstatus im Verwaltungsprotokoll. Der letzte gültige Stand bleibt erhalten.
  Ein leerer Umfang bleibt für Nutzer ohne Preishinweis (keine Rückschlüsse auf fremden Bestand) und blockiert den
  Erststart nicht: Hobby hat vor dem ersten eigenen Posten regulär keinen Umfang.
  Explizite `NULL`-/Nullwerte passender Quellzeilen bleiben gültige Angaben „kein Marktpreis“ und löschen ältere Werte;
  unveränderte erfolgreiche Stände brauchen weiterhin keine neuen Änderungspunkte.
- Wiederholung am selben Tag verwirft alle Ergebnisse von D und rechnet aus dem Stand davor; ein gescheiterter zweiter
  Abruf erhält das `ok` und setzt nur `error_code`. Ein Import für einen Tag vor dem jüngsten Stand wird abgelehnt.
- `syncPrices` (`src/core/pricing/import.ts`) zieht das Spiel vorher um (`migrateGamePrices`) und schreibt dann nur in
  die Preisdatei. Ist der Umzug nicht vollständig markiert (kein Platz, Abweichung, Fehler), schreibt es für dieses Spiel
  nichts, weder Punkte noch `price_fetch` (Ergebnis `PRICES_MIGRATION_PENDING`); der Altadapter liest die alten Punkte, der
  nächste Lauf versucht den Umzug erneut.

## Referenzfelder (T2.0)

- Cardmarket liefert neben den Wertfeldern `trend`, `trend-holo`, `trend-foil` die Durchschnitte `avg7`, `avg30`, `avg7-foil`,
  `avg30-foil` (Parser `modules/sources/cardmarket/price-guide.ts`, Fähigkeiten in `index.ts`). Der Recorder `syntheticGuide`
  ersetzt jede Zahl außer `0` und `null`; Fixture mit allen Referenzfeldern: `modules/sources/cardmarket/fixtures/prices/references.json`,
  Gate `tests/gates/fixture-content.test.ts`.
- Manifest-Vertrag `priceReferences: { source, field, base, confirm? }[]` (`src/core/modules/game-manifest.ts`): je Wertfeld eines
  Spiels die Basis (`avg30`) und die Bestätigung (`avg7`), Foil analog; nur Felder derselben Quelle und Währung, nie selbst ein
  Wertfeld. `trend-holo` (Pokémon Reverse) hat keine eigenen Durchschnitte und bleibt „nicht geprüft“.
- `src/core/pricing/references.ts`: `priceReferences(manifest, source)`, `referenceFields(manifest, source, field)` und
  `withReferences(scope, refs)`, das jedem Wertfeld im Importumfang seine Referenzen desselben Produkts mit `history: false` beigibt.
  Referenzen werden nie Preis-Schlüssel (`catalog_price_key`) und zählen nie als Wert.
- Lesen: `read.current(key)` liefert `price_current`, nur für den jüngsten `ok`-Stand der Quelle (mit Altersregel), sonst `null`.
  Ein Import entfernt `price_current` aller Reihen der Quelle außerhalb seines Umfangs, damit kein veralteter aktueller Wert bleibt.
  Nachweis: `src/core/pricing/reference-fields.test.ts`.

## Ausreißer (T2.1, ohne Gedächtnis)

Entscheid Oliver 25.10.2026 (Spec §5): je (Reihe, Tag) nur aus Rohwert und Referenzen desselben Tages und derselben Quellzeile;
kein Anker, keine Episode, kein Zustand früherer Tage. So hängt nichts davon ab, wer die Reihe vorher beobachtete.

- Regel: `decideOutlier` (`src/core/pricing/outliers.ts`, rein, ganzzahlig in Cent): `r = avg7`, ersatzweise `avg30`; gehalten, wenn
  `v ≥ 10 Cent` und `|v − r| > T · r`; dann zählt `r`. Ohne beide Referenzen oder unter 10 Cent nicht geprüft, `NULL` kein Preis. Im
  Manifest heißt `avg7` weiter `confirm`, `avg30` `base`.
- SQL: `applyOutliers` (`src/core/db/prices/outliers.ts`) in der Übernahme-Transaktion, seitenweise zu 5.000 Reihen je Wertfeld.
  `price_suspect` (Schemaversion 3) je gehaltenem Tag `value_minor` (Rohwert), `counted_minor`, `reference`. `price_admitted` nur
  Abweichungen (`held` = Durchschnitt; `raw` = Ende einer Abweichung ohne neue Rohwert-Zeile); der Vortag wird nur gelesen, um diese
  Zeile zu sparen, nie für die Entscheidung. Eine Wiederholung am selben Tag ersetzt die Zeilen des Tages.
- Eingeschaltet über `beginImport(…, { outliers: { references, threshold } })`; `syncPrices` übergibt die Referenzen des Manifests
  und `priceOutlierThreshold(db)`. Ohne `outliers` (E2E-Preise, Teil-1-Tests) ist jeder Rohwert zugelassen.
- Schwelle: `priceOutlierThreshold`/`setPriceOutlierThreshold` (`src/core/settings.ts`, Schlüssel `priceOutlierThreshold`,
  0,2–5,0, Standard 0,5, Fehler `INVALID_THRESHOLD`), Verwaltung → Instanz → Preisdaten (`OutlierThresholdForm`,
  `savePriceOutlierAction`). Wirkt ab dem nächsten Import: `applyOutliers` hält die verwendete Schwelle in derselben Transaktion in
  `meta` (`source:<id>:outlier_threshold`); Summen über `read.current` lesen sie über `read.outlierThreshold`.
- Lesen: `read.admitted` setzt `held: true` an gehaltenen Tagen; `read.history(key).suspects` = `{ day, minor, counted, reference }[]`.
  Nachweise: `src/core/pricing/outliers.test.ts`, `src/core/pricing/store/outliers.test.ts`; Größentest mit Prüfung:
  Messung.
- Schemaversion 3: Eine Datei mit Version 2 baut `openPriceFileWrite` an Ort und Stelle um (`upgradeV2`): `price_admitted` bleibt,
  jede `held`-Zeile der Episoden-Logik wird eine Marke mit dem damals gezählten Wert und der Referenz `v2`, Endzeilen entfallen; der
  Verlauf bleibt. Referenzen liegen nur für den jüngsten Import vor (`price_current`), darum rechnet `syncPrices` danach je Quelle
  nur den jüngsten `ok`-Tag zustandslos neu (`recomputeAfterUpgrade` → `recomputeLatestDay`, Kennzeichen `meta.recompute_outliers`).
  Bis zum Umbau öffnet ein Leser die Datei nicht (kein Preis, Health `broken`). Ältere Versionen gehen weiter in Quarantäne.

## Profile und Sichtbarkeit (T2.3)

`src/core/pricing/visibility.ts` entscheidet beides; niemand sonst liest `priceProfile`.

- Profil der Instanz: `priceProfile(db)` (`instance_meta.priceProfile`: `hobby` | `collector` | `pro`, ohne Wahl `hobby`),
  setzen über `changePriceProfile(admin, p, { prune })` (`pricing/admin.ts`, nur Admin) bzw. `setPriceProfileSync(tx, p)` in einer
  laufenden Transaktion (Ersteinrichtung); `priceVisibility(p)` → `{ current: 'own' | 'all', history: 'own' | 'all' }` (Hobby own/own,
  Sammler all/own, Pro all/all).
- Umfang des Imports: `priceScope(db, gameId, source)` (stromweise): Hobby `neededPriceKeys` mit Verlauf; Sammler dazu alle Reihen
  aktiver Katalog-Objekte (`allPriceKeys`, `src/core/userdata/instance/pricing.ts`) nur als aktueller Wert; Pro dazu alle aktiven mit
  Verlauf. Die benötigten Reihen stehen bei jedem Profil mit Verlauf im Umfang, auch für ausgemusterte Objekte mit Posten.
  `syncPrices` nimmt ihn statt `neededPriceKeys`. Aufwärts schreibt der nächste Import Anfangspunkte (Zeitraum öffnet), nichts rückwirkend.
- Verlauf für ein Konto nur über `itemPriceHistory(ctx, itemId, variant)` → `{ series: [{ source, sourceName, externalId, field, periods, points,
  suspects, okDays, rebuiltSince }] } | null` (Manifest-Regeln der Variante, nur eingeschaltete Quellen; `okDays` = Tage mit
  `ok`-Abruf in den Zeiträumen, `read.okDays`). Bei Hobby und Sammler `null` ohne eigenen Besitz der (Objekt, Variante), auch wenn ein
  Verlauf existiert; sonst ab dem ersten `ok`-Abruf nach dem frühesten Besitzbeginn dieser Kombination (`ownVariantSince` liest nur
  `collection_entry.owned_since`, dazu `read.firstOkSince`, `clipHistory`), damit fremder früherer Besitz nichts verrät; Marken ab
  diesem Tag (je Tag entschieden, also gleich mit oder ohne früheren Fremdbesitz). Im Altadapter ist `firstOkSince` der erste
  `price_fetch`-`ok` mit `attempted_at` ≥ Besitzbeginn (`legacyFirstOkSince`). Pro: alles.
- Wert erst ab dem eigenen Abruf (Entscheid Oliver 25.10.2026): bei Hobby und Sammler zählt ein Marktwert für ein Konto erst ab dem
  ersten eigenen erfolgreichen Abruf nach `owned_since` (`ownedAt` in `src/core/pricing/value.ts`: je Berechnung einmal
  `ownVariantsSince` und je (Spiel, Quelle) `read.okRuns`, dann binäre Suche je Posten; gilt für `collectionValue`,
  Tagesstände über `snapshotAll`, die Bestandsliste und `catalogPrices` für eigene Kombinationen); davor Kaufpreis-Ersatz bzw. ohne
  Wert. Bei Sammler zeigt der Katalog in dieser Zeit den aktuellen Preis wie für jede fremde Kombination: Katalogpreise gelten
  nicht als Hinweis auf fremden Besitz (Entscheid Oliver 25.10.2026). Pro wie bisher. Nachweis:
  Vergleichstests mit und ohne früheren Fremdbesitz in `src/core/pricing/visibility.test.ts`.
- Besitzbeginn `owned_since` (Migration `0012_owned_since`; bestehende Posten bekommen den Zeitpunkt der Migration, nie `created_at`,
  Entscheid Orchestrator 24.10.2026): gesetzt beim Anlegen, neu beim Wechsel
  von Objekt oder Variante (`updateEntry`, `repointEntries` für eigene Produkte ↔ Katalog) und beim Wiederherstellen auf dessen
  Zeitpunkt, nie aus der Exportdatei (der Export enthält ihn nicht). Bleibt bei Anzahl, Zustand, Ordner, Kaufpreis, beim Umhängen auf
  eine Alias-ID desselben Objekts und beim Zusammenführen zweier gleicher Posten (der frühere bleibt; ein Merge geschieht nur bei
  gleichem (Objekt, Variante)). Nur E2E: `backdateE2ERestoredOwnership` setzt ihn nach dem Testexport auf dessen Anlage.
- Abwärts: Daten bleiben stehen, werden nicht fortgeschrieben (Zeitraum schließt; `price_current` außerhalb verfällt mit dem nächsten
  Import) und nicht angezeigt. Rückfrage `previewPriceProfile(admin, to)` → `{ from, to, down, bytes }` mit `outsideScopeBytes`
  (Anteil der Zeilen außerhalb je Tabelle × Größe laut `dbstat`); `changePriceProfile(admin, to, { prune })` setzt das Profil und löscht
  mit `prune` im Worker (Job `price-prune` → Aufgabe `prices-prune` → `pruneOutsideScope`: App schließt ihre Verbindungen, Löschen in
  einer Transaktion, `VACUUM`). Gelöscht wird nie mehr, als das dann gültige Profil braucht; das Löschen vergisst den Importzustand
  (`source:<id>:state`), damit der nächste Abruf voll lädt statt `unchanged` zu melden. SQL: `src/core/db/prices/prune.ts`.
- Verwaltung → Instanz → Preisdaten: `PriceProfileForm` (`src/components/app/admin-prices.tsx`), Actions `previewPriceProfileAction`,
  `changePriceProfileAction`. Nachweise: `src/core/pricing/visibility.test.ts` (zwei Konten, auch Suche und Katalog-Preise),
  `src/core/pricing/store/prune.test.ts`, `src/core/pricing/admin.test.ts`, E2E `e2e/settings-admin.spec.ts`.

## Schnittstellen für T2.2, T2.4, T2.5

- **Abschlag:** Nach der Wahl des zugelassenen Werts kann ein Faktor je Zustand und Sprache greifen, nur auf Karten und nur im Wertweg ([Abschlag](bestand-wert.md#abschlag-je-zustand-und-sprache-spec-csv-bestellt-abschlag-3)). `marketUnitsAtSync`, Preisverlauf, Katalogpreise und der Summenmodus bleiben roh.
- **T2.2 Summen (fertig):** `collectionValueSync` liest `read.admitted` (Spiel-, Ordnersummen, Tagesstand), die Summen halten also
  den zugelassenen Wert. Je Posten liefert `ValuedEntry` `held` und, wenn gehalten, `rawMinor` (Rohwert desselben Abrufstands aus
  `read.raw` in derselben Lesesitzung) und `countedMinor` (gezählter Durchschnitt je Stück); die Aufschlüsselungen (gesamt/Spiel/Ordner/Art) zählen `heldPieces` (betroffene Stücke).
  Oberfläche: Hinweis „Ausreißer gehalten: Quelle meldet …, gezählt wird der Durchschnitt …“ am Posten (`HeldOutlier`,
  next-intl `value.heldOutlier`)
  und „n Stücke mit gehaltenem Ausreißer“ in der Hinweisbox (`value.heldPiecesHint`, nur n > 0). Kein neuer Lesepfad, kein SQL
  außerhalb von `db/prices`. Tests: `src/core/pricing/value.test.ts` (gehaltener und ungehaltener Posten, Summe und Stücke);
  ein E2E-Fall entfällt, weil der E2E-Seed ohne Ausreißerkonfiguration importiert und so keinen gehaltenen Ausreißer erzeugen kann.
- **T2.4 Katalog-Preise:** nur `catalogPrices` (`src/core/pricing/value.ts`) ändert sich. `priceVisibility(priceProfile(db)).current`
  = `all` (Sammler und Pro): auch fremde (Objekt, Variante) mit `read.current` (gilt nur am jüngsten `ok`-Stand; die
  Kombinationen kommen aus den Preis-Schlüsseln der aktiven Objekte, `catalogVariants` in `pricing/value.ts`); eigene weiter
  `read.raw`. Bei Hobby bleibt alles wie zuvor (nur eigene Kombinationen). Der Verlauf bleibt bei allen Profilen außer Pro
  für eigene Kombinationen (`itemPriceHistory`, T2.5). Nie Verlauf, `held` oder Marken in diese Daten. Nachweis:
  `src/core/pricing/catalog-price.test.ts` (Hobby fremd ohne Preis; Sammler und Pro fremd mit Preis, fremder Besitz ändert
  die Antwort für ein Konto nicht; Quellen-Schalter bei allen Profilen).
- **T2.5 Verlauf je Objekt:** ausschließlich `itemPriceHistory`. Die Linie zeigt den Rohwert (alle `points`, auch Sprünge) an den
  `okDays` innerhalb der halboffenen `periods`; Tage ohne Abruf, `NULL` und Zeit ohne Besitz unterbrechen sie, sie endet am letzten
  erfolgreichen Tag (Kalender-Achse, senkrechte Übergänge). Ausreißer nur als Marke daneben, als Text außerhalb von `role="img"` und
  in der Tabelle (Spalte „Marke“, Zeilen auch für gehaltene Tage ohne neuen Rohwert). Jede Marke ist ein gehaltener Tag mit dem
  gezählten 7- bzw. 30-Tage-Durchschnitt; „bestätigt“ gibt es nicht. „neu aufgebaut seit …“ aus `meta.quarantine_history` (`readQuarantineHistory`,
  je Reihe als `rebuiltSince`). Oberfläche: `PriceHistory` (`src/components/app/price-history.tsx`) am Bestandsposten und als
  Aufklapper „Verlauf“ an der Katalogzeile, umschaltbar zur Tabelle; die Katalog-Verlaufszeile entsteht nur mit Daten
  (`hasHistoryData`, pure in `price-history-points.ts`), sonst bliebe eine leere Tabellenzeile.

## Ersteinrichtung und Bootstrap (T3.1, T3.3)

Spec §6. Zustand in `instance_meta`, gelesen nur über `setupStatus(db)` (`src/core/setup/state.ts`):

```ts
setupStatus(db): { completedAt: string | null; bootstrap: 'pending' | 'running' | 'done' | 'failed' | null;
                   error: { code: string; step: 'catalog' | 'prices'; at: string } | null; profileNotice: boolean }
```

- Schlüssel: `setup_completed_at` (Marker), `setup_bootstrap`, `setup_bootstrap_catalog_at` (catalog-sync dieser Kette war schon
  erfolgreich), `setup_bootstrap_error`, `setup_profile_notice`. Migration `0013_setup_marker`: Eine Instanz mit mindestens einem
  Konto gilt als eingerichtet und bekommt den Hinweis; ohne Konto bleibt sie uneingerichtet. Bestehende Instanzen haben keinen
  Bootstrap (`bootstrap: null`).
- **Gemeinsame Worker-Queue (T3.1):** `workerQueue(scheduler)` (`src/core/jobs/queue.ts`) reiht `catalog-sync`, `price-sync`,
  `collection-snapshot`, `price-delete` und `price-prune` hintereinander; beim Stopp startet nichts Wartendes mehr. Ein Job in der
  Queue wartet nie selbst auf einen anderen Job der Queue. Nachweis: `src/core/jobs/queue.test.ts`.
- **Gesamtfrist `price-sync`:** zwei Stunden ab dem Moment, in dem der Lauf in der Worker-Queue an der Reihe ist (`PRICE_SYNC_DEADLINE_MS`), als Zeitpunkt an den Worker (`runPricesInWorker(…, deadlineMs)`).
  `syncPrices` und der abschließende Tagesstand brechen am nächsten Prüfpunkt ab, der Job endet mit `DEADLINE`; den Tagesstand bringt dann
  der Abendlauf `collection-snapshot`. Tests: `src/core/pricing/job.test.ts`, `src/core/pricing/admin.test.ts` (echter Worker).
- **Bootstrap (T3.3):** Job `setup-bootstrap` (`src/core/setup/bootstrap.ts`, ohne Zeitplan, nicht in der Queue) mit Startaufgabe
  (`atStart` im Scheduler): Ist die Kette offen (`pending`, oder `running` nach Absturz oder Stopp), läuft sie beim Start weiter.
  Ablauf: `running` → `catalog-sync` für alle eingeschalteten Spiele (bei `CATALOG_UPDATE=false` mit `packageOnly`, also Paket
  ohne Quellen) → `price-sync` → `done`. Ist ein Job schon belegt (`skipped: running`), wartet die Kette dessen Ende ab
  (`scheduler.wait`) und startet ihn erneut für sich; `stopping` bricht ab und lässt `running` stehen. War catalog-sync erfolgreich,
  setzt eine spätere Fortsetzung oder ein neuer Versuch nur mit price-sync fort.
- **Fachlicher Erfolg:** catalog-sync `ok` **und** ohne `package.error` im Ergebnis (ein fehlendes Paket, `skipped: 'no-package'`,
  ist kein Fehler); price-sync `ok` **und** keine Quelle mit `status: 'error'` außer `PRICE_SCOPE_EMPTY` (regulär bei Hobby vor dem ersten Posten; `off` ist kein Fehler, sonst `SETUP_PRICES_FAILED`).
  `error` und `skipped` gelten als Fehlschlag. Bei reinem Paketbetrieb (`CATALOG_UPDATE=false`) muss danach jedes eingeschaltete
  Spiel einen Katalog haben (`catalogMissing`: aus diesem Lauf, einem früher vollständigen Paket oder früheren Abgleichen); sonst
  `SETUP_CATALOG_MISSING` im Schritt `catalog`, und „Erneut versuchen“ beginnt wieder beim Katalog. Fehlschlag → `failed` mit `{ code, step, at }`; der Job-Lauf steht im Protokoll.
  Ein gescheiterter Bootstrap läuft nie von selbst wieder an.
- Nachweise: `src/core/setup/bootstrap.test.ts`, `complete.test.ts`, `setup-migration.test.ts`. Abnahme Teil 3 (T3.4):
  `src/core/setup/bootstrap-chain.test.ts` — frische Instanz je Profil mit echter Kette (Paket über den gebauten Worker, Preise
  über `syncPrices` mit synthetischem Cardmarket-Guide), Absturz zwischen Marker und Jobstart mit Neustart der Runtime,
  gescheiterter Bootstrap und „Erneut versuchen“; Assistent, Abbruch mit Standards und zweiter Aufruf im E2E
  (`e2e/first-run.setup.ts`).

### Schnittstelle für den Assistenten (T3.2) und das E2E (T3.4)

```ts
import { completeSetup, type SetupChoices } from '@/core/setup/complete';
completeSetup(admin: UserContext, choices: SetupChoices | null): Promise<{ completedAt: string }>
type SetupChoices = { language: 'de' | 'en'; country: string; games: string[]; profile: 'hobby' | 'collector' | 'pro';
                      registrationOpen: boolean; confirmMinAgeDays: number; confirmMinEntries: number; currencies?: string[] };
```

- Nur Admin (`FORBIDDEN`). Eine `BEGIN IMMEDIATE`-Transaktion prüft, dass `setup_completed_at` fehlt, speichert Sprache und Land
  **des Admin-Kontos**, genau die gewählten Spiele als eingeschaltet (alle anderen aus), das Profil, die Registrierung und die
  Bestätigungsregel, setzt den Marker, `setup_bootstrap = pending` und löscht den Profil-Hinweis; danach startet der Bootstrap.
  `null` heißt **Abbrechen**: nur Marker und Bootstrap, alle Einstellungen bleiben bei den Standards.
- **Fester Fehlercode `SETUP_DONE`** (`APIError` mit Status `CONFLICT`), wenn der Marker schon gesetzt ist, auch beim zweiten von zwei
  gleichzeitigen Abschlüssen; nichts wird geändert. Die Oberfläche leitet dann zur Verwaltung. Weitere Codes: `BAD_REQUEST`
  (Profil, Spieleliste, Registrierung), `UNKNOWN_GAME`, `INVALID_COUNTRY`, `INVALID_LANGUAGE`, `INVALID_NUMBER` (0–100.000).
- Der Assistent braucht eine `adminAction` darum (Kontokennung zuerst) und für Weiterleitungen `setupStatus(db).completedAt`.
  `currencies` (Teil 4): Währungen des Admin-Kontos, nur angebotene (nach den gewählten Spielen), sonst `INVALID_CURRENCY`. Die Oberfläche (`setup-wizard.tsx`, Doku:
  [Oberfläche](oberflaeche.md)): fünf Schritte, Weiterleitung über die Übersicht (nicht über das Layout — ein `redirect`
  im `(app)`-Layout lief in einen RSC-Flight-Loop), Abbruch mit Standards über `cancel: '1'`, erwartete Katalog- und
  Preisgrößen aus `priceSize` der Spielmodule (`gameManifestSchema`, nur Anzeige).
- **Verwaltung → Instanz:** `SetupNotices` (`src/components/app/admin-setup.tsx`) zeigt einen offenen Bootstrap (nur Hinweis),
  einen gescheiterten mit Schritt und Code und „Erneut versuchen“ (`retrySetupBootstrapAction` → `retrySetupBootstrap`, nur bei
  `failed` oder `pending`, sonst `CONFLICT`) sowie bei bestehenden Instanzen „Neu: Preisumfang wählen“ mit „… behalten“
  (`confirmPriceProfileAction` → `confirmPriceProfile`). Ein Profilwechsel (`changePriceProfile`) löscht den Hinweis ebenso.

## Dateiverwalter und Signal

- App: `priceFiles(dir).read(gameId)` (eine nur lesende Verbindung je Datei), `release`/`reacquire`; `closeDatabase`
  schließt die Lesestellen des Datenordners mit.
- Worker: `workerFileRelease(parentPort, { local })` fragt die App über den Elternthread (`filesRequest`/`filesAck`,
  beantwortet in `src/core/catalog/worker-client.ts`). Ohne Antwort binnen 30 s: Fehler `PRICES_RELEASE_TIMEOUT`, keine
  Quarantäne. Beschädigt heißt nur `integrity_check`, Schema (Pflichttabellen und -spalten, geprüft beim Öffnen) oder
  Version; `SQLITE_BUSY`, `EACCES`, voller Datenträger nicht. Eine neuere Schemaversion (`PRICES_SCHEMA_NEWER`) bleibt
  unberührt; eine ältere gilt als beschädigt.
- Quarantäne: Vor dem Verschieben vermerkt `quarantinePriceFile` den Vorgang in `prices/quarantine/<spiel>.pending.json`.
  Bricht der Worker danach ab, meldet Health `rebuilding`, und das nächste `openForImport` schließt ab: Eintrag in
  `meta.quarantine_history` der neuen Datei, Rückgabe `quarantined`, Vermerk gelöscht.

## Umzug aus `price_point` (T1.5)

- Worker-Aufgabe `prices`: zuerst `migrateLegacyPrices` für alle Spiele mit alten Punkten (auch ausgeschaltete), dann
  je Spiel `syncPrices`, das am Ende `finishPriceMigration` aufruft.
- Ein alter Punkt gehört zu einem Spiel, wenn ein Preis-Schlüssel eines Objekts dieses Spiels auf ihn zeigt; Punkte ohne
  Schlüssel (verwaist) werden nicht übertragen und mit dem Leeren gelöscht. Punkte an Tagen ohne `ok` waren nie
  sichtbar und werden gezählt (`ignoredPoints`), nicht übertragen.
- Marker: `meta.migrated_at` in der Preisdatei, `prices:migrated:<spiel>` und global `prices_migrated_at` in
  `instance_meta`; Leeren in Stapeln zu 500. Mit Marker der Preisdatei, aber ohne den der Hauptdatei wird nur geprüft;
  weichen die Altdaten ab, wird neu übertragen (keine Dauersperre). Kein Platz (< 2 × Größe von `price_point`, `dbstat`):
  `prices:migration:blocked` mit `{ gameId, neededBytes, freeBytes, at }` (`migrationBlocked(db)`), Hinweis in der
  Verwaltung (Instanz → Preisdaten).
- Gefüllte Vorversion: `tests/fixtures/db/after-0011.sqlite`; Test `src/core/pricing/store/migrate.test.ts`.

## Health, Verwaltung und Löschen

- `priceHealth(main)` (`src/core/pricing/store/health.ts`): je eingeschaltetem Spiel `migrating` (noch Altadapter und alte
  Punkte vorhanden), `rebuilding` (Worker hält die Datei, `priceFiles(dir).released`, Quarantäne noch nicht abgeschlossen
  oder danach noch kein `ok`-Import), `broken` (nicht lesbar oder ein Leser hat einen Lesefehler gemeldet), `missing`,
  sonst `ok`; `degraded` bei `missing`, `broken`, `rebuilding`.
  `/api/health` ergänzt mit Admin-Sitzung `prices` und `pricesDegraded`, `status` hängt nur an der Hauptdatei.
- Verwaltung → Instanz → Preisdaten: `adminPriceFiles` (`src/core/pricing/admin.ts`) mit Größe je Datei, letzter Quarantäne
  und blockiertem Umzug; `deleteGamePricesAction` → `deleteGamePrices` → Job `price-delete` (nur auf Anforderung, dieselbe
  Warteschlange wie `price-sync`) → Worker-Aufgabe `prices-delete` → `deletePriceData` (App schließt erst ihre Verbindungen,
  dann gehen Datei, `-wal`, `-shm`). Der Umzugs-Marker bleibt; der nächste Abruf legt die Datei neu an.
- Sicherung und Rücksicherung: [Sicherung](../betrieb/sicherung.md).
- Größen- und Speichertest (T1.7): `src/core/pricing/store/price-file-scale.test.ts`, `price-file-memory.test.ts`; Werte (Schemaversion 2
  hält den Zuwachs aus Spec §3 ein): Messung.
  Die Grenze im Größentest ist eine Regressionswache, kein Produktlimit (Entscheid Oliver 24.10.2026); steigt der Bedarf begründet, wird sie angehoben.

## USD über TCGCSV (Teil 4)

Spec §5, §7; Entscheide Oliver 24./25.10.2026. Aufzeichnung, Untertypen und Messung: Nachweis Teil 4.

### Quellen-Vertrag und Abruf (T4.1, T4.2)

- `src/core/modules/source-module.ts`: Preisquellen haben genau eine `currency` (alle Preisfelder in ihr), `defaultEnabled` (ohne gespeicherte
  Einstellung; `sourceEnabled(db, id)` wertet ihn aus), optional `requestBudget: { perDay }`, `marketLanguages`, `exclusivePriceKeys` und
  `priceGuideVersion(ctx, config)` (Datenstand vor dem Laden).
- Begrenzter Mehrfachabruf: `PriceGuideContext.readText(url)` / `readJson(url)` (`src/core/pricing/guide-file.ts`), nur für Quellen mit
  `requestBudget`; je Aufruf eine Anfrage (Weiterleitungen zählen einzeln), Antwort höchstens 64 MiB, Mindestabstand je Quelle über alle Läufe
  des Prozesses. Budget: `requestBudget(db, source)` (`src/core/pricing/source-requests.ts`), gleitende 24 Stunden in `instance_meta`
  (`source:<id>:requests`, Anfragen je Stunde, jede berührte Stunde zählt), erschöpft → `SOURCE_BUDGET_EXHAUSTED`.
- Modul `modules/sources/tcgcsv/` (USD, aus per Vorgabe, `models: ['a']`, `packageFields: ['keys']`, 100 ms, 10.000 Anfragen am Tag): je Spiel
  `last-updated.txt`, die Gruppen der Kategorie und je Gruppe die Preise; Umschlag `success`/`errors`/`results` geprüft, jede fehlerhafte
  Gruppe bricht den Import des Spiels ab (Tag `error`, kein NULL). `externalId` = `productId:subTypeName`, gespeichert nur `marketPrice`.
  Recorder: `pnpm exec tsx scripts/record-fixture-tcgcsv.ts` (Netz nur TCGCSV; Preise synthetisch).
- `syncPrices`: Import je Quellwährung; mit `priceGuideVersion` steht nach jedem vollständigen Import `{ version, scope }` in `meta`
  (`source:<id>:state`, Umfang als ordnungsunabhängige Prüfsumme). Gleicher Datenstand und gleicher Umfang → Tag `ok` ohne Neuladen
  (`recordUnchanged`, Ergebnis `unchanged: true`; ein schon vorhandenes `ok` von D behält `data_created_at`, bekommt aber den neuen
  Prüfzeitpunkt `published_at`, damit ein danach eingetragener Posten den Wert ab dieser Prüfung sieht); ein Fehler setzt den Stand nie. Ergebnis je Quelle mit `exclusivePriceKeys`:
  `ambiguous` (Zahl mehrdeutiger Schlüssel).

### Zuordnung (T4.3)

- Manifest `sources.tcgcsv = { categoryId, subTypes }` für Magic (1), Pokémon (3), Lorcana (71); je Variante genau ein Untertyp
  (`configSchema`). Preisregel `{ source: 'tcgcsv', field: 'marketPrice' }` nach Cardmarket. One Piece und Riftbound: keine TCGplayer-ID → kein USD.
- Loader: `tcgcsvExternalId(config, variant | null, productId)` (`modules/sources/tcgcsv/price-guide.ts`, Sealed nur `Normal`); IDs nur aus
  MTGJSON (`tcgplayerProductId`, etched `tcgplayerEtchedProductId`), TCGdex (`thirdParty.tcgplayer`), LorcanaJSON (`externalLinks.tcgPlayerId`).
  Katalogbeleg in `origin.tcgplayerIds`; `priceKeys` bleibt `packbinder`. Das Paket behält diese Zuordnungs-Schlüssel (`packageFields: ['keys']`, Entscheid Oliver 14.11.2026), keine Preiswerte; der Datenbau lädt dafür nichts von TCGCSV.
- Mehrdeutig (`exclusivePriceKeys`): Ein Schlüssel an mehr als einem Objekt fällt aus dem Importumfang (`neededPriceKeys`/`allPriceKeys`
  mit `PriceKeyRules`, Index `catalog_price_key_lookup`) und wird gezählt; kein Merge, kein Alias, kein Namensabgleich. Beim Lesen liefert er
  nie einen Preis, auch keinen vorher gespeicherten (`ambiguousKeysOf` in `src/core/userdata/instance/pricing.ts`: Summen, Tagesstand und
  Katalogpreise über `unitPriceSetup`, Verlauf in `itemPriceHistory`).
- Nur Englisch (`marketLanguages: ['en']`): Umfang, Wert (`unitPrice` je Posten-Sprache), Besitzbeginn (`ownVariantsSince` je Sprache) und
  Verlauf (`itemPriceHistory`, USD-Reihe nur bei eigenem Posten in `en`) richten sich danach. Der Verlauf am Posten zeigt nur Reihen,
  deren Sprachregel die Sprache des Postens zulässt (`historyForLanguage`), auch bei Pro.

### Währungen (T4.4)

`src/core/pricing/currency.ts`:

```ts
BASE_CURRENCY = 'EUR'
knownCurrencies(): string[]                        // EUR + Währungen registrierter Preisquellen (gültige Kaufpreis-Währungen)
availableCurrencies(db, { anyGame? }): string[]    // angeboten: EUR immer, weitere mit eingeschalteter Quelle für ein eingeschaltetes Spiel
currencyChoices(db, { anyGame? }): string[][]      // [['EUR'], ['USD'], ['EUR', 'USD']] bzw. [['EUR']]
accountCurrencies(ctx): Promise<string[]>          // Wahl des Kontos (erste = Hauptwährung), nur angebotene; sonst Vorbelegung nach Land
setAccountCurrenciesSync(ctx, list)                // in der Transaktion von updateAccountProfile/Ersteinrichtung; nur angebotene, sonst INVALID_CURRENCY
mainCurrency(ctx): string                          // Kaufpreis-Währung neuer Posten
```

- Tabelle `account_currency(user_id, currencies JSON)` (Nutzerdaten, nicht im Export), Repo `src/core/pricing/repo/account-currency.ts`.
- `EntryInput.purchaseCurrency` (Standard `mainCurrency`), Dublettenschlüssel von `addEntry`, `updateEntry` stellt ohne Umrechnung um;
  Server-Actions lesen das Formularfeld `purchaseCurrency` (`entryInputFrom`, `entryPatch`). Konto „Sprache und Währung“ (`AccountForm`,
  Feld `currencies` = `EUR` | `USD` | `EUR,USD`), Ersteinrichtung Schritt 1 (`SetupChoices.currencies`, `CurrencySelect`, `useCurrencyLabel`).
- Migration `0014_currencies` (gefüllte Vorversion `tests/fixtures/db/after-0013.sqlite`).

### Wert, Tagesstand, Export (T4.5)

- `collectionValue(ctx, filter, opts): ValueSummary` – die Felder oben sind der EUR-Teil wie bisher; `byCurrency: Record<currency,
  CurrencySummary>` (`{ total, byGame, byFolder, byKind, entries }`) je angebotener Währung, dieselben Posten in derselben Reihenfolge.
  Quellenwahl je Währung, kein Rückfall; `ValuedEntry.purchaseCurrency`; Kaufpreis-Ersatz, Einstand (`cost`) und Differenz nur in der
  Kaufpreiswährung (Posten anderer Kaufpreiswährung zählen dort weder als Einstand noch als unbekannt).
- Tagesstand: EUR in den Spalten, weitere Währungen in `collection_snapshot.currencies` (`SnapshotCurrency`, gleiche Felder in
  snake_case). `snapshotSeries` → `SnapshotDay` (EUR-Felder) mit `currencies: Record<currency, SnapshotDayPart>`; eine nicht angebotene
  Währung wird ausgeblendet, ohne EUR-Ersatz; alte Stände gelten als EUR, `restored` wird nie nachgerechnet.
- Export: `entries[].purchaseCurrency`, `snapshots[].currencies` (optional); Wiederherstellen prüft die Währung (`knownCurrencies`) und behält
  USD-Anteile auch auf einer Instanz mit TCGCSV aus (ausgeblendet).
- `catalogPrices(ctx, itemIds, { currencies })` – Standard nur EUR; je Preis `currency`.
- Ausreißer USD: nicht geprüft (Spec §5, Entscheid Orchestrator 25.10.2026), keine `priceReferences` für `tcgcsv`.
- Nachweise: `src/core/pricing/source-requests.test.ts`, `usd-import.test.ts`, `usd-mapping.test.ts`, `currency.test.ts`, `usd-value.test.ts`,
  `usd-outliers.test.ts`, `modules/sources/tcgcsv/price-guide.test.ts`, `src/core/db/currency-migration.test.ts`.

### Geld-Anzeige je Währung (T4.7a)

- Beträge nur mit Währung: `Money`/`MaybeMoney` (`src/components/app/value.tsx`, Pflichtfeld `currency`, `Intl` mit der Sprache der Seite),
  `Totals.currency` aus `toTotals(value, currency)`; Summen je Kontowährung über `currencyTotals(value, accountCurrencies)`
  (`src/app/_lib/collection-view.ts`). `ValueTile` und `KpiPanel` nehmen `Totals[]` (je Währung ein Teil), die Übersicht zeigt je Währung
  einen `TotalsHero` („Gesamtwert in …“), nie eine Summe über Währungen.
- Liste: `listEntryRows(ctx, { …, currencies })` (Standard `accountCurrencies`) liefert je Posten `values[]` je Währung und
  `purchaseCurrency`; die Felder `valueMinor`, `basis`, `differenceMinor` … sind die erste Währung und Sortierwährung. Differenz nur in der
  Kaufpreiswährung, Einstand immer in ihr.
- Graph: `chartPoints(days, currency)` (EUR aus den Feldern, sonst `currencies[c]`, fehlender Anteil = Lücke), `chartSeries(ctx, game,
  currencies)` → `CurrencySeries[]`; `CollectionChart` zeichnet je Währung Richtwert und Einstand, die Achse trägt bei mehreren Währungen
  Zahlen ohne Zeichen, die Tabelle steht je Währung.
- Katalog: `catalogPriceLines` fragt `catalogPrices(…, { currencies: accountCurrencies })`, `PriceLine.currency`. Verlauf (Liste, Katalog)
  nur Reihen in Kontowährungen (`onlyCurrencies`, `src/app/_lib/catalog-data.ts`); `PriceHistory` zeichnet je Währung einen eigenen Block.
- Eintragen und Bearbeiten: `PurchaseFields` bzw. `PriceCurrency` (`src/components/app/entry-save.tsx`) zeigen mit mehreren Kontowährungen
  eine Auswahl (Feld `purchaseCurrency`, vorbelegt mit der Hauptwährung, beim Bearbeiten auch die bisherige Währung), sonst nur das Zeichen;
  das Zeichen ist die Währung, die gespeichert wird. Letzte Werte und gehaltene Entwürfe behalten Betrag und Währung nur zusammen
  (`keepPurchase` in `src/components/app/last-values.ts`): passt die Währung nicht mehr zum Konto, entfallen beide; ein Betrag ohne Währung
  (vor Teil 4) gilt als EUR.
- CSV: Spalten „Kaufpreis (Minor je Stück)“ und „Währung“.
- E2E: `demo-game` hat TCGCSV (synthetische Kategorie 71) und je Probekarte einen USD-Schlüssel; `seedE2EPrices` schreibt alle Währungen
  (Reihenwährung = Quellwährung) und nur Tage nach dem letzten ok-Abruf. Der Preisabruf der Ersteinrichtung vermerkt heute TCGCSV als „aus“;
  `watchE2EAccounts` setzt danach den heutigen Tag einmal neu. `e2e/currency.spec.ts` schaltet TCGCSV für das Konto `waehrung@example.test`
  ein und am Ende wieder aus.

### Währungen und Quellenangabe in der Oberfläche (T4.7)

- Verwaltung → Instanz → „Währungen“ (Spec §7.7a, §7.7b): `currencyAdminRows(db)` (`src/core/pricing/currency.ts`) liefert je Währung mit
  Preisquelle für ein eingeschaltetes Spiel die Quellen (Schalter `setSourceEnabled`) und die Spiele; ohne Spiel fällt die Währung weg, die
  Einstellung bleibt. Oberfläche `AdminCurrencies`; Rechtshinweis bei `defaultEnabled: false`.
- Fußzeile je Seite statt Quellenangabe am Wert: `PriceFooter` mit `priceSourceNotes` (nur Quellen sichtbarer Marktwerte bzw. Verläufe,
  Datenstand = jüngster Stand je Quelle); Datenstand am Wert nur über `notableDay` (älter als ein Tag, `fetch-failed`, `stale`).
  Einzelheiten: [Oberfläche](oberflaeche.md).
- Profil-Stichpunkte (`ProfileFacts`) im Assistenten und unter Preisdaten.

### ADR-Nachtrag und Messung (T4.8)

- ADR 0001 hat den Nachtrag „USD über TCGCSV in v0.1“ (Entscheid Oliver 24.10.2026) und die neue Tabellenzeile TCGCSV.
- Probelauf: `pnpm exec tsx scripts/probe-usd.ts [ausgabe.json]` (Netz: TCGCSV alle Gruppen von Magic, Pokémon, Lorcana ≈ 700 Anfragen,
  dazu LorcanaJSON, ein MTGJSON-Set und eine TCGdex-Karte; seriell unter `flock`, nur Zahlen). Ergebnis in Spec §3 und im
  Nachweis Teil 4.

## Archiv-Import (Umzug aus PKMN Studio, Teil 2)

Spec Umzug §3, Plan A1/A2. Betrieb:
Umzug aus PKMN Studio; Nachweis und Messung:
Nachweis Teil 2.

```ts
import { importPriceArchive, type PriceArchiveMapping, type ArchiveRow, type ArchiveTarget, type ArchiveKeyLookup } from '@/core/pricing/archive';
type PriceArchiveMapping = { gameId: string; source: string; mapper(lookup?: ArchiveKeyLookup): (row: ArchiveRow) => ArchiveTarget;
  shadows?: { field: string; shadow: string; reason: string }[] };   // Punkt = Wert von `shadow` am selben Tag → verworfen, gezählt
type ArchiveTarget = { externalId: string; field: string; group?: string } | { skip: string };   // Art (Karten, Sealed); Grund gezählt
importPriceArchive(pricesDir, { mapping, lookup?, file, timezone, now?, dryRun?, batchSeries? }): Promise<ArchiveResult>
```

- Befehl `pnpm import:price-archive --game <spiel> --source <quelle> --file <csv.gz> [--dry-run]` (`src/core/pricing/archive-cli.ts`,
  im Image `node dist/import/price-archive.mjs`): nur bei gestoppter App unter `packbinder.lock`, nur für ein Spiel mit umgezogenen
  Preisen (`pricesMigrated`; sonst überschriebe der Umzug aus `price_point` das Archiv). Zuordnungen je (Spiel, Quelle) in
  `modules/importers/index.ts` (`priceArchiveMappings`, in Tests zusätzlich `tests/helpers/demo-price-archives.ts`).
- Eingabe: CSV (gzip) mit Kopfzeile; Pflichtspalten von `price_history` aus PKMN Studio (`item_id`, `item_type`, `price`, `currency`,
  `source`, `price_type`, `variant`, `snapshot_date`, `recorded_at`), weitere Spalten werden ignoriert, Reihenfolge beliebig; leer =
  `NULL`. Zeitstempel mit Zone. Tag = Kalendertag von `snapshot_date` in `TZ`; mehrere Punkte am Tag → größtes `recorded_at`
  (Mikrosekunden), bei Gleichstand die spätere Zeile. Zeilen dürfen unsortiert sein. Gezählt statt übernommen: `invalid`, Gründe der
  Zuordnung, `no-date`, `no-price` (≤ 0), `currency` (≠ Währung des Feldes), `after-boundary`. Ein Feld, das die Quelle nicht hat,
  bricht vor dem Schreiben ab (`ARCHIVE_FIELD`), ebenso fehlende Spalten (`ARCHIVE_HEADER`) und eine Reihe mit Punkten
  verschiedener Arten (`ARCHIVE_GROUP`).
- **Archivgrenze** `price_archive.last_day` je Quelle: Tag vor den ersten eigenen Preisdaten (ohne welche: Tag vor dem Import),
  gesetzt mit dem ersten Schreiben und danach nie verändert. Erste eigene Daten = frühester von: gemerktem ersten Erfolg
  (`meta` `source:<id>:first_ok`, setzt `commitStage`, bleibt auch, wenn derselbe Tag später als `off` verbucht wird), frühestem
  eigenem `ok` in `import_run`, frühestem Zeitraum oder Wert der Quelle (`firstOwnDay`). Tage eigener Abrufe (jeder Status) bis zur
  Grenze überspringt das Archiv (`ownRunPoints`); `writeArchiveBatch` lehnt zusätzlich jeden Archivzeitraum ab, der einen
  vorhandenen Zeitraum derselben Reihe überlappt (`ARCHIVE_OVERLAP`, Transaktion zurückgerollt).
- Leere alte Erfolgsmarker sind keine eigenen Preisdaten: Ohne `price_series` für die Quelle liefert `firstOwnDay` keine Grenze
  aus `first_ok` oder leeren `ok`-Tagen. `openPriceFileWrite` bereinigt beim nächsten Lauf solche `first_ok`-/Versionsmarker sowie
  eigene leere `ok`- und `PRICE_SCOPE_EMPTY`-Einträge automatisch (`repairEmptyImports`). Archivtage, echte Reihen, andere Quellen
  sowie echte Fehler-/Off-Tage bleiben unberührt. Reihenfolge beim Import: erst der erste echte TCGCSV-Abruf, dann das Archiv bis
  zum Vortag.
- **Getrennter Schreibweg** (`src/core/db/prices/archive.ts`): Vorprüfung und Staging nur mit einer lesenden Verbindung (eine Datei
  der Version 3 bleibt dabei unverändert) und einer privaten temporären SQLite-Datei; erst mit übernehmbaren Punkten öffnet der Import
  schreibend (legt die Datei an bzw. baut sie auf Version 4 um) und schreibt in einer
  Transaktion Grenze, Datei-Prüfsumme und `import_run` je Archivtag (`ok`, `archive = 1`, `published_at` = Tagesende UTC,
  `data_created_at` leer); danach ganze Reihen in Stapeln zu 500 je Transaktion mit `cursor`. `price_current`, eigene Zeiträume und
  Abrufe, `price_admitted` und `price_suspect` bleiben unberührt; Archivtage gelten als „nicht geprüft“.
- **Beobachtungstage statt Punkttage** (Entscheid Orchestrator zu Teil 2): Eine Quelle wie
  PKMN schreibt bei kleiner Änderung keine Zeile, ein fehlender Punkt heißt dort „unverändert“. Beobachtungstag einer Art (Zuordnung
  `group`, etwa Karten und Sealed getrennt) ist jeder Archivtag mit irgendeinem Punkt dieser Art. Eine Reihe ist ab ihrem ersten
  Punkt an jedem Beobachtungstag ihrer Art abgedeckt; der letzte Wert gilt bis zum nächsten Punkt bzw. bis zur Grenze fort. Ein
  Archivtag ohne Punkt der Art beendet den Zeitraum, nach dem letzten Archivtag endet er am Tag danach (höchstens Grenze + 1); jeder
  Zeitraum beginnt mit einem Punkt (fortgeschriebener Wert), sonst nur Änderungen. Tage ganz ohne Archivpunkt sind keine Abrufe und
  bleiben Lücken (wie ein ausgefallener eigener Abruf). Schattenpunkte (`shadows`) zählen nicht als Beobachtung der Reihe.
- Die Werte werden nicht geglättet: Liefert das Archiv eine andere Kennzahl als der eigene Abruf (PKMN-Karten: gebremster Median aus
  trend/avg30/avg7 statt Rohtrend), springt die Linie an der Archivgrenze (Nachweis).
- `commitStage` öffnet bei der Wiederholung eines Tages nur Zeiträume nach der Grenze und setzt `price_current` nur auf eigene Punkte
  zurück; so bleibt auch der erste eigene Tag nach der Grenze gleich, mit oder ohne Archiv.
- Wiederanlauf: gleiche Datei (SHA-256) setzt hinter der letzten vollständigen Reihe fort; nach `done` meldet sie
  `already-imported`. Für bestehende Reihen ergänzt eine Folgedatei ausschließlich Tage nach `max(import_run.day WHERE archive = 1)` bis zur festen
  Archivgrenze; ältere Tage werden als `already-archived` gezählt. Neue Reihen folgen der unten beschriebenen Tagesregel. Die Untergrenze des laufenden Imports steht atomar mit Datei-SHA
  und Archivtagen in `meta` (`source:<id>:archive_after`), damit ein Abbruch sie nicht auf die bereits neu angelegten Tage vorzieht.
  Nur während `running` ist eine andere Datei verboten (`ARCHIVE_OTHER_FILE`). Ohne einen
  übernommenen Punkt (`empty`, Exit 1) schreibt der Import nichts, auch keine Grenze, legt keine Preisdatei an und baut keine um.
  Eine nicht lesbare Preisdatei (beschädigt, neuere Version, Version 2) bricht mit `ARCHIVE_PRICE_FILE` ab; ein regulärer Abruf
  übernimmt sie vorher.
- Leser: Archivtage sind `ok`-Abrufe und erscheinen in `withPriceRead`, `itemPriceHistory` und `okDays` wie eigene Tage (Sichtbarkeit
  nach Profil). Nachweise: `src/core/pricing/archive.test.ts`, `archive-cli.test.ts`, `src/core/db/prices/file.test.ts` (v3 → v4),
  Größentest `price-archive-memory.test.ts`.

### USD-Archiv aus PKMN Studio (TCG-10)

Entscheid Oliver 14.11.2026: Preisverläufe aus unserem eigenen Projekt dürfen per Archiv-Import übernommen werden,
nicht mehr nur `cm_guide`. Registriert ist zusätzlich `pokemon/tcgcsv` (`pkmnPptUsdArchive`):
`ppt_usd`/`fair`/`catalog_card_usd` `normal`, `reverse`, `holo` → `marketPrice` in USD, externe IDs mit
`Normal`, `Reverse Holofoil`, `Holofoil`. Die Zuordnungsdatei aus Teil 1 bleibt unverändert.

Der CLI bindet `archivePriceKeyLookup` aus der Instanz-Schicht an den Katalog und reicht die reine Lookup-Funktion
an `PriceArchiveMapping.mapper` weiter. Der Importer löst PKMN-ID → Cardmarket-ID → vorhandenen Preis-Schlüssel
auf und speichert Ergebnisse je ID/Variante zwischen. Fehlende und mehrdeutige Zuordnungen werden gezählt.
Beobachtungstage je Variante verhindern, dass Holo-only-Tage die Normal- oder Reverse-Abdeckung verlängern.
WotC-Sets werden wegen nicht rekonstruierbarer Printings als `wotc-set` übersprungen. Trifft die Cardmarket-ID einer
PKMN-Karte im Katalog nur Karten mit anderer Nummer, überspringen beide Kartenzuordnungen die Zeile als `number-mismatch` (TCG-17);
der Befehl reicht dafür `archiveCardNumbers` als `cardNumbers` an `PriceArchiveMapping.mapper` weiter. Bei modernen Holo-only-Karten
bleibt die bereits gespeicherte PPT-Variante bestehen; die ursprüngliche Printing-Zuordnung kann der Ledger nicht belegen.
Archivgrenze, eigene Abrufe, Preisdatei-Transaktionen und USD bleiben unverändert.
Betrieb und Exportfilter.

### Folgedateien mit neuen Reihen

Eine Folgedatei kann zusätzliche Reihen vor dem bisherigen Archivende ergänzen. Neu heißt: kein Wert und kein
Zeitraum bis einschließlich der dauerhaften Quellen-Grenze. Die Menge wird zusammen mit den vorhandenen Abruf-Tagen
im Importzustand fixiert; derselbe Datei-SHA verwendet beim Wiederanlauf denselben Stand. Eine abgeschlossene Reihe
ist beim nächsten Import nicht mehr neu.

Neue Reihen dürfen Punkte an vorhandenen Abruf-Tagen oder vor dem ersten Abruf-Tag der Quelle übernehmen. Lücken
zwischen vorhandenen Tagen werden als `no-run-day` übersprungen. Nur vor dem ersten Abruf-Tag können zusätzliche
Archiv-Abrufzeilen entstehen. Vorhandene Abrufe, bestehende Reihen, aktuelle Preise, Ausreißer und eigene Zeiträume
bleiben erhalten; `already-archived`, `after-boundary` und `ARCHIVE_OVERLAP` gelten weiterhin. Die Beobachtungstage
bleiben je Art getrennt. In einer Folgedatei zählen nur ihre eigenen Tage als Beobachtungstage der Art, nicht alle vorhandenen
Abruf-Tage; an einem Tag mit Kartenabruf ohne Produktpunkt läuft der Produktwert daher bewusst und vertretbar mit dem letzten Wert weiter.
Ein wiederholter eigener Abruf öffnet keinen Archivzeitraum.

Der USD-Archiv-Mapper unterstützt auch Produkt-Verläufe: ausschließlich freigegebene Produkt-IDs, leere Variante,
`ppt_history`, Ziel `tcgcsv`/`marketPrice` mit leerer Katalogvariante und Art `sealed`. Nicht zugeordnete Produkte
werden als `unmapped-sealed` gezählt. Karten-Zuordnungen bleiben unverändert. Der Verlauf endet an der Quellen-Grenze;
die Lücke zwischen Grenze und erstem eigenen Produkt-Abruf kann anschließend der Lückenmodus ergänzen (unten).


### Lückenmodus für Produkte (`--gap`, TCG-31)

`importPriceArchiveGap` ist ein eigener Weg neben `importPriceArchive`; CLI und Zuordnung bleiben gleich.
Er verlangt ein abgeschlossenes Quellenarchiv, sonst `ARCHIVE_GAP_STATE`. Nur Ziele der Art `sealed` sind
zulässig (`gap-not-sealed`). G ist die unveränderte Quellen-Archivgrenze, F der erste Zeitraum der Reihe
mit `from_day > G`, L der jüngste Quellenabruf (jeder Status). Ohne F gilt `gap-no-own-day`, bei F ≥ L
`gap-latest-day`: Ein wiederholter Abruf darf die eingefügten Zeiträume nicht wieder öffnen; `commitStage`
bleibt unverändert, weil die Lückenzeiträume spätestens an F < L enden.

F wird vor dem ersten Schreiben unter `source:<id>:gap_first_own` in `meta` festgehalten (JSON-Objekt,
Schlüssel `JSON.stringify([externalId, field])`, Wert Tagesnummer). Bestehende Einträge gewinnen immer.
Spätere Läufe verwenden dieses F, damit sie neue Lückenzeiträume nicht mit eigenen Zeiträumen verwechseln.
Ohne eigenen Zeitraum wird kein Eintrag angelegt. Werte oder Zeiträume innerhalb (G, F) führen zum
Überspringen der ganzen Reihe (`gap-filled`), auch nach einem abgebrochenen Stapellauf.

Punkte müssen in (G, F) liegen (`gap-outside`) und einen Quellenabruf mit Status `ok` haben (`no-run-day`).
Vollständigkeit sichert der Export: nur Produkte mit `catalog_product_prices.ppt_usd_fetched_at >= F`
übernehmen. Noch nicht nachgeladene Produkte fehlen in der Datei und können später gefüllt werden.
Ein unveränderter Preis braucht keinen Tagespunkt am Ende. Beobachtungstage sind die `ok`-Tage mit irgendeinem
Produktpunkt der Datei; innere fehlende Punkte tragen den letzten Wert fort, der letzte Lückenzeitraum reicht bis F. Staging, `archiveSeries` und `writeArchiveBatch`
bleiben die gemeinsamen Helfer; ganze Reihen werden je Stapel atomar geschrieben, ohne Archiv-Cursor.

Nur Lückenwerte und -zeiträume sowie der genannte F-Schlüssel ändern sich. `price_archive`, dessen Cursor,
`archive_after`, Snapshot, `import_run`, andere Metadaten, Kartenreihen, aktuelle Preise und Ausreißerzustände
bleiben erhalten. Die validierte bestehende Preisdatei wird ohne Schema-Initialisierung oder Reparaturlauf
zum Schreiben geöffnet. `--dry-run` schreibt auch den F-Schlüssel nicht.

Spec und Plan ·
Betriebsablauf
