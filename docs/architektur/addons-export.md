# Addon-Vertrag, Export und Wiederherstellen

Verbindliche Detailregeln zur [Landkarte](../../AGENTS.md). Pfade im Text gelten ab Repo-Wurzel.

## Addon-Vertrag (M4d)

- Addons ausschließlich `modules/addons/`, Register in `index.ts` (v0.1 leer).
  Einzige Import-Fläche: `src/core/addons/public.ts`, ausschließlich Typen.
  `tests/gates/addon-surface.test.ts` sperrt Fabrik-/Host-Importe, auch über Aliase,
  Re-Exporte, Typimporte und dynamische Importe, einschließlich des Test-Addons.
  Symlinks in Addon-Ordnern und freie `require`-Aliase sind verboten; die Registerdatei
  `modules/addons/index.ts` darf die Addon-Einstiege importieren.
  Das statische Gate ist keine JavaScript-Sandbox: Reflexion wie `constructor.constructor`
  wird nicht abgefangen. Addons kommen nur nach Code-Review ins Repo und ins Image,
  niemals durch Nachladen zur Laufzeit.
- Das Grading gehört nicht zum Vertrag (Spec Grading §4): `AddonEntry` und `AddonEntryInput` lassen die Felder aus, `withoutGrade` in `host.ts` begrenzt Eingaben und Ergebnisse von `listEntries`, `addEntry` und `updateEntry`. Ein Addon legt nur Rohkarten an, und `updateEntry` lässt ein vorhandenes Grading stehen. Test: `entry-binding.test.ts`.
- Manifest: `addon-manifest.ts`; Host: `host.ts`. Nur der Kern erzeugt mit `createAddonApi`
  eine API aus dem echten Nutzerkontext; Addons erhalten keine Fabrik und keinen Kontext.
  Bei Registrierung einmal parsen, Metadaten mit `structuredClone` kopieren und tief
  einfrieren; der Zod-Parser steckt als gebundene Funktion in einer eingefrorenen Hülle.
  Nur diese Kopie bestimmt Identität, Rechte, Hosts und Handler-Zuordnung.
  `runAddonPage(ctx, addonId, path)` ruft deklarierte Seitenhandler mit der gebundenen API
  als Parameter auf und gibt nur ein mit `addonPageSchema` (`page-model.ts`) geprüftes Ansichtsmodell
  `{ title, blocks: text | table | stats }` zurück, sonst `ADDON_PAGE_INVALID`; die Oberfläche rendert es unter
  `/de/einstellungen/addons/<id>/…` · `/en/settings/addons/<id>/…` mit Kern-Bausteinen als Text (die alte Adresse
  `/[locale]/addons/<id>/…` leitet dorthin um, `next.config.ts`) (siehe [Oberfläche](oberflaeche.md)); Nutzer-Jobs bekommen sie ebenfalls vom Host. Nach Ende oder Fehler
  eines Handlers sperrt der Host dessen API und gespeicherte `rows()`-Handles über ein
  Live-Flag; alle Methoden prüfen es, `fetch` zusätzlich nach jeder Netzwerkantwort.
  Die API bindet Rechte,
  schreibt Kern-Daten nur über Kommandos. `pricePoints()` liefert die Preispunkte der eigenen (Objekt, Variante) mit derselben
  Sichtbarkeit wie der Preisverlauf (`itemPriceHistory`: Profil, eigene Kombination, ab dem Besitzbeginn, nur Manifest-Regeln
  eingeschalteter Quellen; [Preise](preise.md)): Änderungspunkte, ein Wert gilt bis zum nächsten Punkt,
  `valueMinor: null` heißt ab diesem Tag kein Marktpreis. `rows()` setzt `id` und Nutzerspalte selbst.
  Tabellen benötigen `id TEXT PRIMARY KEY` und eine nicht nullable Nutzerspalte.
  Fremdschlüssel auf Nutzertabellen werden gegen deren Nutzerspalte auf denselben Nutzer geprüft.
- Addon-Migrationen nach den Kern-Migrationen, je Addon eine Transaktion. Registrierung
  vor Klassifikation mit Löschreihenfolge 50, auch für abgeschaltete Addons.
  **Entscheid Orchestrator, v0.1:** Jede SQL-Anweisung wird vor Ausführung gegen eine
  strenge DDL-Positivliste geprüft (`src/core/db/addon-sql.ts`): `CREATE TABLE`,
  `CREATE INDEX ON`, `ALTER TABLE`, `DROP TABLE`/`DROP INDEX` ausschließlich auf eigenen
  deklarierten Tabellen und Indizes mit `addon_<id>_`. Keine DML, Abfragen, PRAGMAs,
  ATTACH, Trigger oder Views; Datenumzüge laufen im Addon-Code über `rows()`.
  Vor Commit werden Änderungen an `sqlite_master` geprüft: nur deklarierte eigene Tabellen
  und Indizes mit `addon_<id>_` auf diesen Tabellen (sowie SQLite-eigene implizite Indizes).
  Trigger, Views, Kern-/Fremdobjekte und deren Änderungen/Löschungen rollen den Lauf zurück.
  `next.config.ts` nimmt `modules/addons/*/drizzle/*.sql` ins Standalone-Artefakt auf.
- `addon_state` hält Schalter und Version; Admin schaltet über `setAddonEnabled`.
  Abschalten sperrt auch bestehende API-Handles; Tabellen bleiben für Löschen/Export.
- Nutzer-Jobs im Scheduler laufen seriell mit eigenem Kontext je Konto; Addon-Callbacks
  erhalten nur ihre API. Instanz-Jobs erhalten weder Kontext noch Nutzer-API.
- Instanz-Gate schützt Unterordner, transitive Re-Exporte und dynamische Importe;
  `catalog/promote.ts` hat denselben Schutz. Prüfung: `tests/contract/addons.test.ts`
  und `tests/gates/addon-surface.test.ts`.
## Export und Wiederherstellen (M4d)

- `exportCollection(ctx)` in `src/core/exchange/export.ts` erzeugt `packbinder-export` v1,
  `exportCsv(ctx)` in `csv.ts` CSV mit UTF-8-BOM und Semikolon (Spalten „Kaufpreis (Minor je Stück)“ und „Währung“, Plan Preise T4.7a;
  dann „Status“ und „Statusdatum“, Spec Öffnen §1; zuletzt „Verkaufspreis (Minor je Stück)“, „Verkaufswährung“, „Gebühren (Minor)“ und
  „Plattform“, Spec Verkaufen §1; danach „Grading“, „Note“ und „Zertifikat“, Spec Grading §4). Formelschutz `protectCell` (`csv-parse.ts`): An jedem möglichen Feldanfang
  (Zellanfang, nach `,`, `;`, Tab oder Zeilenumbruch, nach Anführungszeichen) steht vor `=`, `+`, `-`, `@`, Tab, CR und `'` ein `'`, denn wer mit Komma oder
  Tab liest, teilt die Zelle dort. Der eigene Import nimmt es mit `unprotectCell` eindeutig wieder heraus und prüft die Länge danach: Export und Import
  ergeben genau den Ursprungstext. Zellen mit `;`, `,`, `"` oder Zeilenumbruch stehen in Anführungszeichen.
  Der JSON-Export trägt je Posten `purchaseCurrency` und je Tagesstand optional `currencies` (weitere Währungen außer EUR); ältere
  Exporte ohne `currencies` gelten als EUR. Je Posten außerdem `status`, `statusAt`, `openedFromEntryId` und `purchaseManual`
  (Spec Öffnen §3); fehlen sie (ältere Exporte), gilt der Posten als aktiv, ohne Herkunft, nicht von Hand. Wiederherstellen bildet
  die Herkunft auf die neuen IDs ab und prüft den ganzen Baum mit `validateOpeningTree` (`collection/rules.ts`): Eltern-Posten in der
  Datei, Sealed und `opened`, kein Selbstverweis, kein Zyklus, höchstens 32 Vorfahren (`MAX_OPENING_DEPTH`, wie beim Verteilen), `opened` nur Sealed;
  sonst `INVALID_EXPORT` ohne Änderung.
  Verkaufte Posten tragen `saleMinor`, `saleCurrency`, `saleFeesMinor` und `salePlatform` (Spec Verkaufen §1); fehlen sie (ältere
  Exporte), bleibt der Verkauf unbekannt (`null`). Verkaufsfelder an einem nicht verkauften Posten sind `INVALID_EXPORT`, eine unbekannte
  Verkaufswährung `INVALID_CURRENCY`. Test: `src/core/exchange/sale-exchange.test.ts`.
  Abschnitt `wishlist` (optional, Spec Funktionspaket §1): `items` mit eigenen Objekt-Metadaten und `rows`, höchstens 5.000 je Liste (`INVALID_EXPORT`). Er steht getrennt von `items` der Posten, weil ein Wunsch kein
  eigenes Produkt anlegt: Objekte, die das Ziel nicht kennt, fallen weg und zählen als `wishlistDropped` im Ergebnis; das Formular nennt die Zahl. Neue IDs; Merkmale, die das Objekt hier nicht kennt, werden „egal“;
  treffen sich zwei Wünsche dabei, bleibt der ältere samt Zielpreis. Test: `src/core/exchange/wishlist-exchange.test.ts`.
  Je Zeile optional `targetMinor` und `targetCurrency` (Spec Preis-Hinweise §2); fehlend heißt kein Zielpreis. Nur zusammen und 1–10.000.000, sonst `INVALID_EXPORT`, eine unbekannte Währung `INVALID_CURRENCY`; die Währung muss keine des Zielkontos sein. Test: `src/core/collection/wishlist-target.test.ts`.
  `status` kann `ordered` sein (Spec Bestellt §2, Bestelldatum in `statusAt`); ein bestellter Posten oder eine bestellte Zeile mit Öffnungsherkunft ist `INVALID_EXPORT`. Test: `src/core/exchange/ordered-exchange.test.ts`.
  Je Posten und je Zeile von `pending` optional `gradeCompany`, `gradeLabel`, `gradeCert` (Spec Grading §4); fehlend heißt roh. Das Wiederherstellen prüft Firma, Längen, Paar und Art wie der Kern, auch an den Zeilen. Test: `src/core/exchange/grading-exchange.test.ts`.
  Abschnitt `valueRules` (optional, Spec Abschlag §3): `{ on, rules: [{ kind, key, percent }] }`, Schlüssel geprüft wie in der Einstellung, sonst `INVALID_EXPORT`. Ohne Abschnitt bleibt die Einstellung des Kontos. Als Einstellung blockiert er weder Wiederherstellen noch Konto-Import. Test: `src/core/pricing/value-rules.test.ts`.
  Abschnitt `priceAlerts` (optional, Spec Preis-Hinweise §1): `{ on, percent, minMinor }`, Grenzen wie in der Einstellung, sonst `INVALID_EXPORT`. Ohne Abschnitt bleibt die Einstellung des Kontos. Test: `src/core/pricing/alerts.test.ts`.
  Abschnitt `monthlyReport` (optional, Spec Monatsbericht §2.1): nur `{ on }`; Marker und Abmeldelink reisen nie mit. `on` gilt wie Einschalten (Marker auf den Vormonat), ohne Abschnitt ist der Bericht aus. Test: `src/core/pricing/monthly-report.test.ts`.
  Oberfläche: Einstellungen → Konto (`account-settings.tsx`: Export JSON/CSV/Fotos, Wiederherstellen). Format: `exchange/format.ts`.
- Jede Nutzertabelle trägt im Register `exchange.section` oder einen Ausschlussgrund.
  Export enthält alle eigenen Ordner, Posten, Produkte, Tagesstände, Addon-Zeilen und (ab M5d, optional) den
  Abschnitt `themes` mit eigenen Themes und der Wahl ([Oberfläche](oberflaeche.md#eigene-themes-und-wahl-m5d)),
  den Abschnitt `ideas` mit eigenen Vorschlägen und Stimmen ohne Anzahlgrenze (Wiederherstellen an Schalter und
  Tagesgrenze gebunden, [Ideen](ideen.md#export-und-wiederherstellen)), den Abschnitt `pending` mit der Liste „Zu klären“ (optional;
  Wiederherstellen bildet Ordner, Herkunft und Objekt auf neue IDs ab, Herkunft nur auf einen geöffneten Posten der Datei), den
  Abschnitt `orderImportKeys` mit den verarbeiteten Kennungen des Bestell-Imports (optional; `key` und `createdAt`, doppelte
  Kennungen sind `INVALID_EXPORT`),
  auch bei ausgeschalteten Spielen/Addons. Konto: Anzeigename, Land, Sprache. Keine
  Anmeldedaten, Bestätigungen, Stundenzähler, Marker oder Marktpreispunkte.
- `items` enthält vollständige Metadaten und Quellschlüssel aller referenzierten Katalogobjekte.
  Tagesstände behalten Ursprung, Aufnahmezeit und Zeitzone, dazu `costPieces` (ab M5b1; fehlt in älteren Exporten
  und gilt dann als unbekannt) und ihre Quellen; übernommener Wertverlauf (Quelle `imported`, Spec Karten §3) zeigt nach dem
  Wiederherstellen denselben Wert. Unbekannte Abschnitte/Addons
  werden beim Wiederherstellen mit Hinweis übersprungen.
  Doppelte Tagesstände mit gleichem Tag, Spiel und Art ergeben `INVALID_EXPORT` (400).
- `restoreCollection(ctx, string|Uint8Array)` prüft `RESTORE_MAX_BYTES` vor JSON-Parsing
  (Standard/Maximum 20 MiB, Betreiber darf die Grenze senken). Schema und Grenzen danach; mehr als `ENTRY_ROWS_MAX` (100.000) Posten
  weist es vor der Transaktion mit `ENTRIES_FULL` ab, das Konto bleibt leer.
  HTTP-Wege (M5c1): `GET /api/export`, `GET /api/export.csv`, `POST /api/restore` nach dem Upload-Vertrag
  ([Oberfläche](oberflaeche.md#einstellungen-und-daten-m5c1)).
  Eine `BEGIN IMMEDIATE`-Transaktion schützt Leerprüfung, Paketprüfung, ID-Abbildung und Marker.
- `account_state.restored_export_id` bleibt nach späterem Leeren gesetzt. Neue IDs für
  Ordner, Posten, eigene Produkte und Addon-Zeilen; Nutzerbindung stets aus `ctx`.
  Addon-Fremdschlüssel auf lokale Zeilen werden umgeschrieben, erst beim Commit geprüft.
- Unbekannte Katalog-IDs werden nur bei genau einem passenden Schlüsselbesitzer desselben
  Spiels/der Art zugeordnet; sonst privates Produkt mit `evidence: none`. `own_product.restored_item`
  erhält vollständige Karten-/Set-Metadaten und mehrere Quellschlüssel ohne Vertrauenswirkung.
  Keine Beförderung oder Instanz-Bestätigung aus dem Export. Tage erhalten `origin: restored`.
- Eine M4d-Migration: `0008_addons`, gefüllte Vorversion `after-0007.sqlite` (M4c).
  Prüfwege und begründete Plan-Abweichungen: M4d-Nachweis.

- **Fotos (Spec Bilder B4):** Die JSON-Datei nennt am Posten nur `photo: true`; „Fotos (ZIP)“ (`GET /api/photos.zip`, `photoArchive` in
  `src/core/exchange/photos.ts`) liefert `photos.json` (alte Posten-ID, Dateiname) und die Dateien als Strom, ZIP ohne Abhängigkeit
  (`src/core/exchange/zip.ts`, gespeicherte Einträge, kein ZIP64). Die Zeilen liest der Export unter der Kontosperre und hält die
  Dateien bis zum Ende fest ([Sperren](bilder.md#eigene-fotos-b4)); fehlt trotzdem eine, bricht der Strom ab, ein unvollständiges ZIP
  entsteht nie (auch, wenn das Konto währenddessen gelöscht wird). Das JSON-Wiederherstellen legt für Posten mit Foto die Abbildung
  alt → neu in `photo_restore` ab. „Fotos wiederherstellen“ (`POST /api/restore/photos` über `readUploadToFile`, gestreamt nach
  `DATA_DIR/tmp/`; ohne offene Abbildung vor dem Lesen `CONFLICT` 409 über `precheck`, ohne Temp-Datei) prüft das Verzeichnis des ZIP für alle Einträge (höchstens 2.000 Fotos plus `photos.json`, je 1,5 MB, zusammen so viel
  wie der größte erlaubte Bestand plus 1 MiB, `PHOTO_ZIP_LIMITS`; Größe und CRC bei jedem Lesen) und vor dem ersten Schreiben jede in
  `photos.json` genannte Datei als WebP ohne EXIF/XMP; nicht genannte Einträge werden nie gelesen. Es übernimmt nur Fotos, deren Posten
  unter der Kontosperre noch keines hat (ein Upload währenddessen gewinnt), und streicht erledigte Abbildungen; „Offene Fotos
  verwerfen“ streicht alle. Ohne Stundengrenze, die Grenze je Konto gilt. Langfassung: [Bilder](bilder.md#eigene-fotos-b4).

- Wiederherstellen beförderter eigener Produkte: Ist das Zielobjekt unbekannt, wird das
  neu angelegte private eigene Produkt für dessen Posten wiederverwendet, ohne zweites
  Produkt aus `items`; der vollständige Deskriptor bleibt in `restored_item`.
  Bei bekanntem Zielobjekt bleiben die Posten dort, `via_own_product_id` wird geleert.
  Ein Export verleiht keine Beförderung oder Rücknahme-Herkunft.

## Konto-Import (Umzug aus PKMN Studio)

- Kern, spielneutral: Plan-Typ `src/core/exchange/import-plan.ts`, Schreibweg `importPlan(ctx, plan, { marker, dryRun, replace })` in
  `src/core/exchange/import.ts` über `writeRestored` (ohne `account`, Name/Land/Sprache bleiben). Eine `BEGIN IMMEDIATE`-Transaktion
  für Leerprüfung, Prüfung aller Zeilen und Schreiben; ein ungültiger Eintrag bricht alles ab. Marker in
  `account_state.restored_export_id`: gleicher Marker → `already-imported`, nichts ändert sich; ein anderer Marker blockiert nicht.
  **Entscheid Orchestrator:** Leer heißt `accountContents(ctx)` ohne `collection_snapshot`, `user_theme` und `wishlist_item`; eigene Themes,
  Tagesstände und Wünsche bleiben. Der Probelauf schreibt in der Transaktion und rollt zurück.
- Öffnungen im Plan (Plan Öffnen B1): Posten tragen optional `ref`, `status`, `statusAt` und `openedFromRef` (nur innerhalb des
  Plans). Der Kern bildet sie auf neue IDs ab, prüft den Baum mit `validateOpeningTree` (Sealed, `opened`, kein Zyklus; sonst
  `INVALID_EXPORT`), schreibt Eltern vor ihrem Inhalt und verteilt den Einstand jeder obersten Öffnung mit `distributeSync` in derselben
  Transaktion, ohne Stundengrenze. `openings` im Ergebnis zählt die Verteilungen.
- Manifest und Ersetzen (Plan Öffnen B2): Nach jedem Import liegt in `account_state.import_manifest` (Migration `0018_import_manifest`)
  je Posten, Ordner und eigenem Produkt die ID mit Prüfsumme fest benannter Felder (`src/core/exchange/import-manifest.ts`).
  `replace: {}` ersetzt nur bei genauer Übereinstimmung und ohne weitere Nutzerdaten außer Themes, Tagesständen und Wünschen; auch nicht
  exportierte Nutzertabellen mit Zeilen zählen als `otherTables` (`unexportedContents`, etwa `entry_photo`; ausgenommen Anmeldung einschließlich Passkeys (`passkey`),
  Zähler, Marker, Währungen, Bestätigungen und Freigabe-Anträge),
  `replace: { legacy: { entries, folders, ownProducts } }` ist der einmalige Weg ohne Manifest (`legacyDeviations`, mit Alias-Abgleich).
  Der Befehl ruft vor der Kontoprüfung `registerAddonTables()`, damit Addon-Zeilen zählen. Prüfung,
  `removeImportedContent` und Neuimport in einer Transaktion; Status `replaced`, `changed`, `not-replaceable`. Tests:
  `src/core/exchange/import-replace.test.ts`, Ablauf: Neu importieren.
  Das Manifest enthält auch die Liste „Zu klären“ (`import_pending`, unten); ein älteres Manifest ohne sie gilt als „Liste leer“. Der
  einmalige Weg kennt die Liste nicht und zählt ihre Zeilen als `otherTables`.
- Importierte eigene Produkte: privat, ohne Quellenangabe, `review_held_at` gesetzt (siehe [Bestand](bestand-wert.md)).
  Der Export trägt `ownProducts[].reviewHeld` (fehlt bei nicht zurückgehaltenen und in älteren Exporten); Wiederherstellen setzt
  die Zurückhaltung neu.
- Katalogtreffer für Importer nur über `catalogItemsByKey(db, { gameId, kind, source, externalId })` (aktive Objekte,
  Aliase aufgelöst, je Treffer `setId` nach Set-Alias-Auflösung und `number`, kein Namensabgleich) und `catalogCardsInSet(db, { gameId, setId })`
  (aktive Karten eines Sets, Set-Alias aufgelöst; die Nummer vergleicht das Importer-Modul, Nachtrag Abgleich §1).
- Importer-Module liegen unter `modules/importers/<quelle>/` und erzeugen den Plan ohne Datenbank. PKMN Studio:
  `export.ts` (ZIP/JSON, 100 MiB, Export mit gekappter gelesener Tabelle abgelehnt), `plan.ts` (Regeln Spec Umzug §2.2, Spec Öffnen §4 und
  Nachtrag Abgleich §1), `number.ts` (Nummernübersetzung), `id-map.ts` mit `id-map.jsonl.gz` (nur IDs und Nummern, gelernte Sets über
  `learnSets`), `cli.ts` (Befehl). Der Cardmarket-ID aus der Zuordnungsdatei trauen Plan, `learnSets` und `price-archive.ts` nur, wenn
  die Nummer der Katalogkarte zur PKMN-Nummer passt (`numbersAgree` in `number.ts`, TCG-17; ohne PKMN-Nummer wie bisher, Katalognummern mit `CC` passen zu Classic-Collection-Karten aus PKMN, Set `cel25c` oder `cel25` mit `A`-Nummer). Der Archiv-Import
  gibt Zuordnungen dafür `cardNumbers` (`ArchiveCardNumbers`, im Befehl `archiveCardNumbers` aus `src/core/userdata/instance/pricing.ts`). Betrieb, Ausgabe und Exit-Codes: Umzug aus PKMN Studio.
- Befehle bei gestoppter App: Instanzsperre, `pendingMigrations` muss leer sein (sonst `schema-outdated`), Zielkonto über
  `accountByEmail`; keine Kontoanlage, keine Mails. Gebündelt durch `pnpm build:import` nach `dist/import/` samt
  Zuordnungsdatei; `pnpm test:standalone` führt das Bündel außerhalb des Checkouts aus.

## Liste „Zu klären“ (Nachtrag Abgleich)

Nachtrag Abgleich §2, gebaut in K2; die Oberfläche
(K3, [Oberfläche](oberflaeche.md#übersicht-und-bestand-m5b1)) nutzt ausschließlich diese Schnittstelle.

- **Daten:** Nutzertabelle `import_pending` (Migration `0019_import_pending`, Vorversion `after-0018.sqlite`, Register mit Abschnitt
  `pending`, Konto löschen über das Register). Geschrieben nur vom Konto-Import (`ImportPlan.pending`, dieselbe Transaktion, Teil des
  Manifests), vom Bestell-Import (unten, nicht im Manifest) und vom Wiederherstellen. Felder: `reason` (Code des Importers: `unmatched-no-id`, `unmatched-not-found`,
  `unmatched-ambiguous`, `variant-not-allowed`, `unsupported-language`, `language-choice`, `language-not-allowed`, `other-game`,
  `invalid-condition`, `invalid-quantity`, `unknown-status`; aus Bestellungen `order` und `order-likely-duplicate`, unten), `kind`, `gameId` (leer bei unbekanntem Spiel), `name`, `setName`,
  `number`, `category` (Sealed), `variant`, `language`, `condition` (übersetzt, leer wenn nicht übersetzbar), `quantity` (≥ 0),
  `purchaseMinor`/`purchaseCurrency`/`purchaseDate`, `folderId` (leer, wenn der Ordner gelöscht ist), `note`, `status`/`statusAt`,
  `openedFromEntryId` (übernommene Öffnung) und `itemId` (schon gefundenes Katalog-Objekt; folgt Katalog-Aliasen).
- **Kern** `src/core/collection/pending.ts` (Repo `repo/pending.ts`, Isolationstest), jede Funktion eine `BEGIN IMMEDIATE`-Transaktion,
  fremde oder schon entfernte Zeilen `NOT_FOUND` ohne Änderung:
  - `pendingOverview(ctx)` → `{ rows, heldOwnProducts, count }`; `heldOwnProducts` sind die zurückgehaltenen eigenen Produkte
    (abgeleitet, keine Kopie; „zur Prüfung geben“ über `releaseOwnProduct`/`releaseOwnProductAction`), `count` = Zeilen +
    zurückgehaltene Produkte (Zahl hinter „Zu klären (n)“).
  - `assignPending(ctx, id, { itemId | ownProductId, language?, variant?, condition?, quantity? })` → `{ entry, merged }`: legt einen
    Posten mit den Angaben der Zeile an (fehlende Angaben aus der Zeile, ohne Objekt das schon gefundene) und entfernt die Zeile.
    Status und Datum bleiben (verkauft, geöffnet nur Sealed). Mit Herkunft auf eine geöffnete Öffnung über den Öffnungsweg
    (`addOpeningContentSync`): Einstand wird neu verteilt, der Kaufpreis aus dem Export zählt dort nicht. Sonst Dubletten wie beim
    Eintragen (aktiver gleicher Posten ohne Herkunft und mit gleicher Notiz: Menge addiert, `merged: true`; abweichende Notiz: eigener
    Posten, Entscheid Orchestrator nach dem Gegenlesen), neue Zeilen zählen gegen die Stundengrenze.
  - `choosePendingLanguage(ctx, id, language)`: Zuordnen zum schon gefundenen Objekt mit gewählter Sprache (PKMN `CH` →
    `zh-Hans`/`zh-Hant`).
  - `pendingAsOwnProduct(ctx, id, { name?, category?, language?, condition?, quantity? })` (nur Sealed; fehlende Angaben der Zeile hier
    nachtragen): privates eigenes Produkt (nicht zurückgehalten, zählt
    gegen die Produkt-Stundengrenze), dann Zuordnen; `{ entry, merged, ownProduct }`.
  - `discardPending(ctx, id)`: entfernt die Zeile.
- **Actions** `src/app/_lib/pending-actions.ts` (über `userAction`, Kontokennung zuerst): `pendingOverviewAction(scope)`,
  `assignPendingAction(scope, id, target)` → `{ entryId, merged }`, `choosePendingLanguageAction(scope, id, language)`,
  `pendingAsOwnProductAction(scope, id, { name?, category?, language?, condition?, quantity? })` → `{ entryId, ownProductId }`, `discardPendingAction(scope, id)`. Fehler sind die
  vorhandenen Codes (`NOT_FOUND`, `NOT_ELIGIBLE`, `OPENED_STAYS_SEALED`, `INVALID_VARIANT`, `INVALID_LANGUAGE`, `INVALID_QUANTITY`, `INVALID_CONDITION`,
  `UNKNOWN_GAME`, `RATE_LIMITED`, `DB_BUSY`). Die Suche zum Zuordnen liefert `openingSearchAction(scope, gameId, query, locale)`
  (Katalog und eigene Produkte, Karten mit Varianten und Sprachen); vorbelegen mit `number` bzw. `name` der Zeile.
- **Tests:** `src/core/collection/pending.test.ts` (Zuordnen in einer Transaktion, Doppelaufruf, Fehler ohne Datenverlust, verkauft,
  Öffnungsbezug, Sprache, eigenes Produkt, Verwerfen), `src/core/exchange/import-replace.test.ts` (Manifest, Ersetzen, altes Manifest),
  `src/core/exchange/pending-exchange.test.ts` (Export/Wiederherstellen), `src/app/_lib/pending-actions.test.ts`.
- **Bestellungen** (Spec Bestellungen, Plan P1–P2): Befehl
  `import:pending` (Betrieb), Kern
  `src/core/exchange/pending-import.ts` (`parsePendingFile`, `importPendingOrders`; Repo `repo/order-import.ts` mit Isolationstest).
  Gründe `order` („Aus Bestellung“) und `order-likely-duplicate` („Wahrscheinlich schon eingetragen“: Posten des Kontos mit demselben
  Objekt bzw. ohne Objekt mit gleichem normiertem Namen, dazu Kaufdatum höchstens 7 Tage entfernt oder Stückpreis in derselben Währung
  auf ±1 Minor gleich; bei demselben Produkt nennt die Notiz immer bis zu drei Posten mit Datum und Stückpreis). Verarbeitete
  Kennungen in der Nutzertabelle `order_import_key` (`user_id`, `key`, `created_at`; Migration `0020_order_import_key`, Vorversion
  `after-0019.sqlite`, Register mit Abschnitt `orderImportKeys`, Konto löschen über das Register). Die Zeile zeigt Kaufdatum, Kaufpreis
  je Stück (`Money`) und Notiz; Zuordnen übernimmt Preis, Währung und Datum der Bestellung. Tests:
  `src/core/exchange/pending-import.test.ts`, `pending-import-cli.test.ts`, E2E `e2e/pending.spec.ts`.

## CSV-Import in „Zu klären“ (Spec CSV, Bestellt, Abschlag §1)

- `POST /api/pending/import` mit dem Upload-Vertrag `readUpload` (Sitzung, `Origin`, Kontokennung, `text/csv`, 5 MiB). In der Adresse: `mode=import` schreibt, alles andere ist die Vorschau; `game` für Zeilen ohne Spiel; `new=1` „Als neuen Vorgang importieren“. `GET /api/pending/template.csv`: Beispieldatei.
- Kern: `src/core/exchange/csv-import.ts` (`importCsv`), Leser `csv-parse.ts` (`decodeCsv`: UTF-8 mit oder ohne BOM, UTF-16LE und UTF-16BE mit BOM, UTF-16LE ohne BOM an Null-Bytes erkannt; `parseCsv`: `;` oder `,` aus der Kopfzeile, eine erste Zeile `sep=,` oder `sep=;` legt es fest und zählt als Zeile 1, Anführungszeichen, Zeilenumbruch im Feld, BOM). Ergebnis: `counts` (`rows`, `new`, `likelyDuplicate`, `alreadyImported`, `matched`, `skippedStatus`, `errors`), `errors` (Zeile, Feld, Code; nie Inhalt, höchstens 100), `ignoredColumns`, `saleColumns`, `profile` (erkanntes Format einer anderen App oder `null`), `skippedRows`, `hints` (`price`, `proxy`, `variant`).
- Spalten DE und EN ohne Groß-/Kleinschreibung: Art, Spiel, Name, Set, Nummer, Variante, Sprache, Zustand, Menge, Kaufpreis, Kaufpreis (Minor je Stück, gewinnt), Währung, Kaufdatum, Notiz, Status, Statusdatum und `<Quelle>-ID` (Name des Quellen-Moduls, etwa `Cardmarket-ID`). Pflicht: Name und Menge (`CSV_MISSING_COLUMN`).
  Der eigene Export wird erkannt; `Ordner` nennt die Vorschau als ignoriert. Führendes `'` vor `=+-@` aus dem Export wird entfernt. Die Sprache kommt in der Schreibung des Manifests in die Zeile (`zh-Hant`), eine unbekannte klein. `opened` und `sold` werden gezählt und übersprungen, Verkaufsspalten genannt und ignoriert.
- Grading (Spec Grading §4): `Grading`, `Grade` oder `Note`, `Zertifikat` oder `Certificate`, die Firma ohne Groß-/Kleinschreibung. Alle zählen nur neben `Grading`; ohne diese Spalte sind `Grade`, `Zertifikat` und `Certificate` ignorierte Spalten, denn andere Apps meinen damit oft etwas anderes. `Note` heißt im eigenen Export die Grading-Note, im Englischen aber die Notiz: Sie zählt nur neben `Grading` und ohne `Grade` als Grading-Note. Verstöße sind Zeilenfehler im Feld `grading`. `import_pending` trägt dieselben drei Spalten, `assignPending` gibt sie an den Posten. Die Kennung nimmt das Grading nur auf, wenn es gesetzt ist: Kennungen von Rohkarten bleiben, ein späterer gegradeter Kauf gilt nicht als schon importiert. Die Dublettenprüfung bleibt: Produkt, Datum oder Preis. Konto-Import und Bestell-Import setzen nichts.
- Zeilenfehler blockieren die übrigen nicht; keine gültige Zeile beim Übernehmen: `CSV_NO_VALID_ROWS`. Höchstens 5.000 Zeilen (`CSV_TOO_MANY_LINES`, das Lesen bricht sofort ab, Speicherfall `csv-import-memory.test.ts` in `test:memory`), „Zu klären“ höchstens 10.000 offen (`PENDING_FULL` vor dem Schreiben, auch in der Vorschau).
- Zuordnung: eindeutiger Quell-Schlüssel (`catalogItemsByKey`), sonst bei Karten Set-Code ohne Groß-/Kleinschreibung und Nummer (`catalogSetCodes`, `catalogCardsByNumber` in `import.ts`), nie über den Namen. Sonst bleibt der Wert von Set nur Hinweis. Die Zeile bleibt immer zum Bestätigen in der Liste; der Dialog kommt mit dem gefundenen Objekt vorbelegt (auch Bestellzeilen).
- Gründe `csv` und `csv-likely-duplicate`; Dublettenprüfung `duplicateCheck` in `pending-import.ts`, gemeinsam mit dem Bestell-Import. Kennung `csv:<sha256>` aus normierten Spalten (bei `ordered` samt ausdrücklich geliefertem Statusdatum, nie dem abgeleiteten) und laufender Nummer unter Zeilen derselben Kennung, mit Datum getrennt von ohne, damit Umsortieren nichts ändert; in `order_import_key`. Die Kennung von vorher (ohne Datum, Laufnummer über alle gleichen Zeilen) gilt weiter als schon importiert, sie kann aus einem Upload vor dieser Regel stammen. Damit gilt auch eine Zeile mit Datum als importiert, wenn dieselbe Zeile ohne Datum schon kam: Zweimal hochladen ergibt 0 neue, auch nach Zuordnen oder Verwerfen; `new=1` nimmt eine zufällige Vorgangskennung auf.
- **Dateien aus anderen Apps** (Spec Fremd-Import, Formate): `src/core/exchange/csv-profiles.ts` erkennt ManaBox, Dragon Shield und Collectr an den Pflichtspalten (nie an der Position; trifft keins, gilt das eigene Format unverändert) und bildet Spalten, Zustände und Sprachen nach festen Tabellen ab. Ein unbekannter Zustand ist dort ein Zeilenfehler `CSV_INVALID_CONDITION`, eine Sprache, die das Spiel nicht führt, `INVALID_LANGUAGE`. Kaufpreis nur mit Währungsspalte (ManaBox); sonst steht der Rohwert in der Notiz („Kaufpreis laut Datei: …, ohne Währung“, `0` gilt als leer). ManaBox `Proxy=true` wird Notiz, Collectr `Watchlist=true` ausgelassen und gezählt, Collectr `Grade` geht als Firma und Note in den Grading-Weg, eine leere Nummer heißt Sealed. Kennung `csv:<profil>:<sha256>` samt Rohwert des Drucks.
  Spiel, Zuordnung über Set und Nummer und Druck kommen aus `GameModule.imports` (der Kern nennt kein Spiel): `only` (ManaBox → Magic, höchstens ein Modul je Profil, Vertragstest `importContractErrors`), `categories` (Collectr `Category`: Pokémon, One Piece, Lorcana), `matchSetNumber` (nur Magic für ManaBox und Dragon Shield; sonst bleiben Set und Nummer Hinweis) und `variant` (Druck → Variante). Dragon Shield braucht das Spiel aus dem Formular (`CSV_GAME_REQUIRED` vor dem Lesen der Zeilen). Ein Druck ohne Abbildung bleibt als `import_pending.variant_hint` (Migration 0033); der Zuordnen-Dialog belegt die Variante dann nicht vor. Export, Wiederherstellen und Konto löschen tragen das Feld, die Manifest-Prüfsumme nur, wenn es gesetzt ist.
- Tests: `src/core/exchange/csv-parse.test.ts`, `csv-import.test.ts`, `csv-profiles.test.ts` (Testdateien `tests/fixtures/foreign-csv.ts`), `import-manifest.test.ts`, `src/app/api/pending/import/route.test.ts`.
