# Bestand, eigene Produkte, Wert und Preise

Verbindliche Detailregeln zur [Landkarte](../../AGENTS.md). Pfade im Text gelten ab Repo-Wurzel.

## Bestand und eigene Produkte (M4a)

- Kern-Kommandos in `src/core/collection/commands.ts`: Posten und Ordner (Oberfläche: Bestand und Hinzufügen, [Oberfläche](oberflaeche.md)).
  Nutzerdaten liegen im `repo/store.ts`, jede Funktion nimmt `ctx: UserContext`; `ctx.db` ist
  optional, sonst gilt die Runtime-Verbindung. Isolationstest mit zwei Konten und fremden IDs.
- Schreib-Kommandos lösen IDs innerhalb derselben synchronen `BEGIN IMMEDIATE`-Transaktion auf.
- Reine Lesewege mit Bewertung aller Posten, Bestand (`listEntryRows`) und Übersicht (`collectionValue`), laufen in einer synchronen
  Lesetransaktion (`collectionRead` in `collection/transaction.ts`, `runInReadTransaction` in `db/tx.ts`, `BEGIN DEFERRED`): im WAL-Modus
  warten sie auf keinen Schreiber und halten keinen auf. Sie schreiben nichts (Test unter `query_only`, `src/core/collection/read.test.ts`).
  Preis-Hinweise (`priceAlerts`) verwenden ebenfalls `collectionRead`.
  `resolveCatalogIdSync` ist die gemeinsame Alias-Logik für Leser und Schreiber (höchstens fünf Schritte).
- Karten brauchen eine erlaubte Variante und `MT|NM|EX|GD|LP|PL|PO`, Sealed keine Variante und
  `sealed|damaged`. Geld in ganzen Minor-Einheiten je Währung, Kaufpreis je Stück mit `purchase_currency` (Standard: Hauptwährung des
  Kontos; Teil des Dublettenschlüssels); 0 bleibt erlaubt. Umgerechnet wird nie ([Preise](preise.md#usd-über-tcgcsv-teil-4)).
- `ENTRY_LIMIT_PER_HOUR` (600), `PRODUCT_LIMIT_PER_HOUR` (20), `CONFIRM_LIMIT_PER_HOUR` (30):
  neue Zeilen pro Konto und UTC-Stunde, Zähler in derselben Transaktion; Löschen senkt ihn nicht.
  Ein Merge zählt nicht als neue Zeile und behält die bestehende Notiz.
- Obergrenzen je Konto (`src/core/collection/repo/store.ts`): höchstens `ENTRY_ROWS_MAX` (100.000) Zeilen in `collection_entry`, jeder Status, und
  `FOLDERS_MAX` (1.000) Ordner (`ENTRIES_FULL`, `FOLDERS_FULL`). Geprüft in `insertEntry`, `splitEntry` und `insertFolder`, also an jedem Schreibweg der
  Oberfläche (Eintragen, Teilen bei Verkauf, Öffnen, Ändern und Runden, Inhalt, Zuordnen aus „Zu klären“); gezählt einmal je Transaktion. Wiederherstellen und die
  Import-Befehle schreiben daran vorbei: Ein so gefülltes Konto kann über der Grenze liegen und legt dann nur keine neuen Zeilen an.
- Migration `0005_collection`, gefüllte Vorversion `tests/fixtures/db/after-0004.sqlite`.
- `collection_entry.owned_since`: Besitzbeginn für den Preisverlauf (neu bei Anlage, Wechsel von Objekt oder Variante und
  Wiederherstellen; nie aus der Datei, nicht im Export). Migration `0012_owned_since` (bestehende Posten: Zeitpunkt der Migration),
  gefüllte Vorversion `after-0011.sqlite`,
  Test `src/core/db/owned-since-migration.test.ts`; Regeln: [Preise](preise.md).
  Nachweis und Entscheidungen: M4a.
- Eigene Produkte: Zwei verschiedene berechtigte fremde Konten müssen bestätigen, bevor ein privates Produkt befördert wird; die erste und wiederholte Bestätigung desselben Kontos ergeben `recorded`. Der Admin befördert weiterhin allein.
  `src/core/collection/products.ts`, private `u_`-IDs; Bestätigung und
  Admin-Freigabe in `confirm.ts`, Beförderung ohne Primärschlüssel in `src/core/catalog/promote.ts`.
  `listUnconfirmed(ctx)` zeigt private Produkte anderer Konten und offene Kandidaten, nie Eigentümer oder Quellen-URLs;
  Nutzern nie die eigenen, dem Admin auch die eigenen. Der Admin bestätigt allein, auch eigene Produkte, ohne
  Mindestalter und Mindestposten (Rolle laut Datenbank, Entscheid Oliver 22.10.2026); für alle anderen gilt die Regel,
  ein Nutzer bestätigt nie sein eigenes Produkt. `reviewState(ctx).eligible` prüft dasselbe ohne Fehler (Menüpunkt und Reiter „Prüfen“).
  Neue Katalogobjekte bekommen `l_`-IDs und ausschließlich Herkunft `packbinder`.
  Nur serverseitig belegtes `sourceRef.evidence=unique` mit freiem Schlüssel liefert
  Quellen-/Preis-Schlüssel. `createOwnProduct` stuft mitgegebenes `unique` auf `none`
  und verwirft externe IDs; von außen bleibt höchstens `none` oder `ambiguous`.
- Zurückgehaltene eigene Produkte (Umzug aus PKMN Studio, Migration `0015_own_product_review_hold`, Vorversion
  `after-0014.sqlite`): `own_product.review_held_at` gesetzt heißt keine Prüfliste (`unconfirmedProducts`, `unconfirmedProductCount`,
  `unclassifiedProductsPage`), keine Zusammenführung im Abgleich (`mergeOwnProductsByKey`); `confirm` und `approveOwnProduct`
  antworten `NOT_FOUND` ohne Bestätigung, `promoteOwnProduct` `needs-admin`/`REVIEW_HELD`. Nur der Eigentümer hebt sie auf
  (`releaseOwnProduct`, Knopf „zur Prüfung geben“ am Posten). Test: `src/core/collection/review-hold.test.ts`.
- `src/core/settings.ts`: `confirmMinAgeDays` (14) und `confirmMinEntries` (5) in `instance_meta`;
  Admin ändert sie über `setConfirmationSettings`. Eigentümer bestätigen sich nicht selbst.
- Kontenübergreifende Schritte liegen ausschließlich in `src/core/userdata/instance/collection.ts`:
  synchroner erster Parameter `tx: Db`; Importe nur aus dem Kern außerhalb von Addons.
  `user-scope` prüft diese Grenze einschließlich dynamischer Importe und Re-Exporte aus App/Addons.
  `confirm` gibt bei fremden Produkten nur das Ergebnis zurück; die offene Liste enthält keine
  Nutzer-IDs, Quellen-URLs oder Rohdatensätze.
- `collection_entry.via_own_product_id` merkt die Herkunft beim Umhängen und beim Anlegen
  über ein bereits befördertes Produkt. Die Rücknahme hängt ausschließlich dessen markierte
  Eigentümer-Posten zurück; direkte Posten bleiben am Katalogobjekt. Merges verlangen deshalb
  auch gleiche Herkunft. Änderungen über Katalog-Aliase erhalten die Herkunft.
- Rücknahme auf das Subjekt setzt die Quellen-Evidenz auf `none`, damit Abgleich/Paketimport
  das Produkt nicht erneut automatisch zusammenführt. Lokale, ausschließlich eigene
  Katalogobjekte ohne verbleibende Posten, Paket-Zuordnung oder weitere Produktverweise werden
  samt Abhängigkeiten entfernt. Geteilte/bereits zusammengeführte Objekte bleiben;
  `retireItem` sperrt neue Posten. Konto löschen erhält fremde Posten und beförderte Objekte;
  ihr Herkunftsverweis wird über `ON DELETE SET NULL` geleert.
- Quellenabgleich und Paketimport hängen private Produkte mit eindeutig belegtem Schlüssel
  über die Instanz-Schicht um, sofern Spiel, Art und vorhandene Postenmerkmale passen.
- Worker-Tests bauen über `tests/helpers/catalog-worker.ts` nach `.next/test-worker`;
  Runtime und Worker verwenden dieselbe native SQLite-Bibliothek. Die kopierten Standalone-
  Abhängigkeiten gehören ausschließlich zum Produktions-/Standalone-Test.
- M4a umfasst A1 und A2; M4b ergänzt A3 über `collection/url-learning.ts`.
  `learnFromProductUrl(ctx, url)` verarbeitet nur Quellen mit `parseProductUrl`, `slugify` und
  Manifest-Konfiguration `urlGame`/`urlCategories`. `cachedProductList` bekommt ausschließlich
  Cache-Lesen, keinen Netzabruf. Eindeutige Sealed-Treffer dürfen intern `unique` samt Schlüssel
  erzeugen; alle anderen bleiben eigene Produkte ohne belegten Schlüssel. Ein fehlender Cache
  erlaubt nur einen eindeutigen Katalogtreffer mit `list-unavailable`. Karten-URLs liefern `none`.
  `catalog_link` speichert ausschließlich den Pfad eines belegten Katalogtreffers.
  `urlLearningSource(gameId)` nennt die Quelle eines Spiels für den Link-Text, mit `name` aus dem Quellen-Modul.
- URL-Fixtures unter `modules/sources/cardmarket/fixtures/urls/` enthalten nur Pfade/Namen/IDs,
  aus CDX und Export-Produktlisten; Preis-Fixtures bleiben ausschließlich synthetisch.
  Je zehn Beispiele für Pokémon, Magic und One Piece, sechs für Lorcana und zwei für Riftbound;
  Einschränkungen, Gegenbeispiele und Quellen im M4b-Nachweis.
## Katalogkorrekturen prüfen

Spec: Katalog korrigieren §3; Halten in Abgleich, Paket und Alias:
[Katalog](katalog.md#korrekturen-spec-katalog-korrigieren-stufe-1).

- Vorschlagen (`proposeCorrection` in `src/core/collection/corrections.ts`, Nutzerzugriffe in `repo/corrections.ts`): jedes Konto an aktiven
  Objekten eingeschalteter Spiele, ohne Mindestalter und Mindestbestand. Prüfung je Feld (`CORRECTION_INVALID`), heutiger Wert
  `CORRECTION_UNCHANGED`, 20 je Stunde (`takeRate`, Art `correction`, `RATE_LIMITED`), höchstens 200 offene je Konto (`CORRECTION_LIMIT`,
  `CORRECTION_LIMITS`). Ein neuer Vorschlag desselben Kontos für dasselbe Feld ersetzt den offenen mit neuer ID; Bestätigungen des alten zählen
  nicht. Zurückziehen nur den eigenen (`withdrawCorrection`), eigene offene Vorschläge je Objekt über `ownCorrections`.
- Bestätigen (`confirmCorrection` in `confirm.ts`, kontenübergreifend in `src/core/userdata/instance/corrections.ts`): dieselben Regeln wie bei
  eigenen Produkten, `catalog_confirmation` mit Art `correction`. Zwei andere berechtigte Konten oder der Admin allein, auch für den eigenen
  Vorschlag. Eine Bestätigung zählt für genau einen der Vorschläge desselben Feldes (die eigenen für die übrigen werden widerrufen); der erste mit
  zwei gewinnt (`corrected`), die übrigen schließen. Belegte Nummer: `needs-admin`, der Katalog bleibt, der Vorschlag erscheint nur noch in der
  Verwaltung (`adminCorrectionProposals`), wo der Admin ihn verwirft (`rejectCorrectionProposal`).
- `listCorrectionProposals` zeigt Objekt, Feld, heutigen und vorgeschlagenen Wert und Notiz, nie das Konto; Nutzern nie die eigenen, dem Admin
  auch die eigenen; `reviewState(ctx).open` zählt sie mit. Liste „Bestätigt“ mit Quellwert: `listCatalogCorrections`, Zurücknehmen:
  `revertCatalogCorrection` (nur Admin).
- Konto löschen entfernt offene Vorschläge (Register), bestätigte Korrekturen bleiben ohne Urheber.

## Eigenes Foto (Spec Bilder B4)

- Je Posten höchstens ein Foto (`entry_photo`, Nutzerdaten, fällt mit dem Posten per Fremdschlüssel); Datei
  `DATA_DIR/images/user/<userId>/<entryId>.<sha256>.webp` (je Stand eine Datei), nur an den Eigentümer. In Listen geht es dem Katalogbild vor.
- Kern: `src/core/collection/photos.ts` (`savePhoto`, `photoFile`, `deletePhoto`, `sweepPhotos`, `removeAccountPhotos`), Zugriffe nur über
  `src/core/collection/repo/photos.ts` mit Isolationstest. Grenzen und Freigabe als Katalogbild: [Bilder](bilder.md#eigene-fotos-b4).

## Status und Öffnen (Spec Öffnen, Plan O1/O2)

- `collection_entry.status` (`active|opened|sold|ordered`, Standard `active`; `ordered`: [Status „bestellt“](#status-bestellt-spec-csv-bestellt-abschlag-2)), `status_at` (Datum JJJJ-MM-TT), `opened_from_entry_id`
  (Herkunft aus einer Öffnung, `ON DELETE SET NULL`, kein Selbstverweis per `CHECK`) und `purchase_manual` (Kaufpreis von Hand).
  Migration `0017_entry_status` hängt die Spalten an (keine Neuanlage der Tabelle), gefüllte Vorversion `after-0016.sqlite`,
  Test `src/core/db/entry-status-migration.test.ts`.
- **Nur `active` zählt:** Wert und Tagesstand (`valueEntries`), Liste, Sortierung und Zahlen (`rawRows`, `entryCounts`), Suche
  (`searchOwnEntries`), Katalog „im Bestand“ (`ownedBy`, `pieces` in `catalog/repo/browse.ts`), Prüfen (`reviewGameIds`,
  `confirmationAccount`), Besitzbeginn und Katalogpreise (`ownVariantsSince`, `ownVariantSince`, `ownedVariants`) und die Addon-Liste
  (`listEntries` über `activeEntries`). Gate `tests/gates/entry-status.test.ts`: jede Abfrage auf `collection_entry` in `src/` und
  `modules/` nennt den Status oder steht mit Grund auf der Ausnahmeliste (Schreibwege, Export, Posten per ID, Instanz-Umhängen,
  benötigte Preis-Schlüssel). Test aller Leser: `src/core/collection/status.test.ts`.
- `purchase_manual` wird nur am Inhalt einer Öffnung gesetzt und nur, wenn `updateEntry` den Kaufpreis oder seine Währung wirklich
  ändert (die Oberfläche sendet den Preis auch bei Notizänderungen); ein geleerter Preis gibt den Posten der Verteilung zurück.
  Ohne Herkunft bleibt jeder Posten `false`, damit er weiter zusammenführt.
- Zusammenführen (`addEntry` mit `merge`) nur mit aktiven Posten ohne Herkunft und ohne Preis von Hand; nie über Öffnungen hinweg.
  Ein geöffneter Posten bleibt Sealed (`updateEntry` auf eine Karte: `OPENED_STAYS_SEALED`).
- Export, CSV und Wiederherstellen tragen die Felder: [Export und Wiederherstellen](addons-export.md#export-und-wiederherstellen-m4d).
- **Öffnen und Verteilen** (Plan O2): Kommandos in `src/core/collection/opening.ts`, synchrone Verteilung in `distribution.ts`
  (`distributeSync` für Aufrufer in einer Transaktion, etwa den Konto-Import). Eine Öffnung ist ein eigener Sealed-Posten mit Status
  `opened`; ihr Inhalt verweist auf ihn, auch selbst geöffneter Inhalt (Baum Display → Booster → Karten).
  - Zu verteilen: Kaufpreis je Stück × Stück der Öffnung in deren Kaufpreiswährung, abzüglich Preise von Hand in dieser Währung.
    Gewicht je Stück: Marktwert am Tag der Öffnung (`status_at`) über `marketUnitsAtSync` in `pricing/value.ts`, also derselbe Preisweg
    wie der Bestandswert (Quellen-Reihenfolge und -Schalter, Sprache, zugelassener Wert, bei Hobby und Sammler sichtbar erst ab dem
    eigenen Besitzbeginn aktiver Posten). Ohne Preis das Gewicht des Durchschnitts der Stücke mit Preis, ohne jeden Preis gleichmäßig.
  - Ganze Cent je Stück nach größtem Rest (Gleichstand: größeres Gewicht, dann Anlage, dann ID; Posten-IDs sind monotone ULIDs, also
    Anlage = Eingabereihenfolge); ein Posten wird für den Rest geteilt (`splitEntry`). Geöffneter Inhalt wird nie geteilt: er bekommt
    seinen genauen Anteil (auch ungerade Cent), speichert davon den abgerundeten Stückpreis und reicht den ganzen Anteil an seinen
    Inhalt weiter. Deshalb beginnt jede Verteilung an der obersten Öffnung (`distributeTree`), auch beim Nachtragen an einer inneren;
    die Summe der Blätter ist exakt (Sollwert 1.001 Cent über zwei gemeinsam geöffnete Booster). Vor jeder Verteilung werden
    Rundungszwillinge (aktiv, nicht von Hand, gleiche Merkmale außer Menge und Preis) wieder zusammengeführt (`mergeEntries`), damit
    wiederholtes Verteilen nicht weiter teilt; welcher Zwilling den Rundungscent trägt, kann dabei wechseln, die Summe nicht. Ein Posten
    mit eigenem Foto wird dabei nie gelöscht (bleibt eigene Zeile).
  - Unbekannter Einstand: Inhalt ohne Kaufpreis (außer von Hand). Preise von Hand über dem Betrag (auch tiefer im Baum): übrige Stücke 0, `manualExceeds`.
    Nicht verteilbarer Rest (noch kein Inhalt ohne Preis von Hand, „später weiter erfassen“): `unassignedMinor`.
  - Neu verteilt wird nach `addOpeningContent`, nach `updateEntry`/`deleteEntry` an Inhalt oder an einer Öffnung und nach
    `resetOpening` einer inneren Öffnung (jeweils der ganze Baum),
    damit der aktive Einstand dem der obersten Öffnung gleich bleibt. Einen geöffneten Posten nimmt `deleteEntry` nicht
    (`OPENING_RESET_ONLY`, Meldung DE/EN): Entfernen nur über `resetOpening` mit seinen zwei Wegen. `OpeningView.contentCostMinor` zählt
    geöffneten Inhalt mit dem aktiven Einstand seines Unterbaums.
  - Öffnen und neue Inhalts-Zeilen prüfen Konto, Status `active` bzw. `opened` und Sealed (`NOT_FOUND`, `ENTRY_NOT_ACTIVE`,
    `OPEN_SEALED_ONLY`, `NOT_OPENED`; zu tiefer Baum `OPENING_TOO_DEEP`, unbekannter Weg beim Zurücksetzen `INVALID_RESET_MODE`); jede neue
    Inhalts-Zeile zählt gegen `ENTRY_LIMIT_PER_HOUR`, Teilen beim Öffnen und Runden nicht. Höchstens 200 Zeilen je Aufruf (`TOO_LARGE`).
  - Sollwerte und Tests: `src/core/collection/opening.test.ts` (feste Zahlen je Fall, zwei Ebenen, Zurücksetzen, Profile),
    `opening.isolation.test.ts`, Actions `src/app/_lib/opening-actions.test.ts`.

### Schnittstelle für die Oberfläche (O3)

- Server Actions in `src/app/_lib/opening-actions.ts` (alle `userAction`, Kontokennung zuerst; Fehler nur mit vorhandenen Codes):
  - `openEntryAction(scope, entryId, { quantity, date }, lines)` → `{ id }` der Öffnung. Öffnet und legt den Inhalt in einer Transaktion
    an; `lines = []` öffnet ohne Inhalt („später weiter erfassen“). `date` JJJJ-MM-TT, höchstens morgen.
  - `previewOpeningAction(scope, entryId, lines, open?)` → `OpeningView` ohne Änderung: mit `open` für einen aktiven Posten (Dialog
    „Öffnen“), ohne für eine bestehende Öffnung („Inhalt ergänzen“; `lines = []` zeigt den Stand).
  - `addOpeningContentAction(scope, openingId, lines)` → `OpeningView` („Inhalt ergänzen“, auch an inneren Öffnungen).
  - `resetOpeningAction(scope, openingId, 'remove' | 'detach')` → `{ id }` des wieder aktiven Postens (nach Rückfrage).
  - `ContentLine`: `itemId` oder `ownProductId`, `quantity`, `language`, `variant` (Karten), `condition`, optional `purchaseMinor`
    (nur wenn von Hand gesetzt, dann mit `purchaseCurrency` = Währung der Öffnung), `note`.
  - `openingSearchAction(scope, gameId, query, locale)` → Treffer mit `kind` (Karten bei Spielen mit Karten, dazu Sealed), Name,
    Sprachen und bei Karten den Varianten samt Beschriftung; `openingNamesAction`/`openingViewAction` für Namen und Stand.
- Oberfläche `src/components/app/opening-dialog.tsx`, `opening-content-editor.tsx` (Inhalt) und `opening-view.tsx` (Inhaltsliste, Zurücksetzen): Dialog mit Karten (Variante, Zustand MT–PO, Sprache) und Sealed (versiegelt,
  beschädigt); Name, Merkmale und Preistext bleiben im Entwurf; gleiche Zeilen werden nur bei gleichem Preis von Hand addiert
  (`opening-view-lines.ts`); jede Zeile hat einen eigenen Schlüssel (`nextLineKey`); über 200 verschiedene Zeilen meldet der Dialog
  `OPENING_TOO_MANY_LINES` und sendet nicht (nichts wird still geschnitten); die Stückzahl gilt bis zur aktuellen Menge (`openCount`)
  und steht nach dem Schließen wieder auf 1. Beträge in der Kaufpreiswährung der Öffnung; die Vorschau zeigt je Inhaltszeile Menge,
  Stückpreis und Währung. Archiv-Einstieg (`ArchiveLink`, Ziel je Art der Liste über `archiveHref`) auch ohne aktive Posten; „aus
  Öffnung: …“ ist ein Link auf genau diese Öffnung
  (`?archiv=1&posten=<id>`, Filter `entryId` in `listEntryRows`). E2E: `e2e/opening.spec.ts` (Konto `oeffnen@example.test`).
- `OpeningView` (`opening.ts`): `opening` (Posten), `content` (Inhalt jeder Status, Anlagereihenfolge), `contentCostMinor` (Summe in der
  Währung der Öffnung), `manualExceeds` (Hinweis), `unassignedMinor` (noch nicht verteilt). Server-Komponenten rufen `openingView(ctx, id)`.
- Bestand: `listEntryRows(ctx, { …, archive: true })` liefert geöffnete und verkaufte Posten (ohne Wert, mit `costMinor` als Einstand
  vorher); jede Zeile trägt `status`, `statusAt`, `purchaseManual` und `openedFrom` (`{ id, name, statusAt }` für „aus Öffnung: …“).
  `entryCounts(ctx).archived` zählt `{ opened, sold }` für „n geöffnet“ in der Übersicht.

## Verkaufen (Spec Verkaufen)

- Verkaufsfelder am Posten: `sale_minor` (Stückpreis brutto), `sale_currency`, `sale_fees_minor` (Gebühren für die verkauften Stück),
  `sale_platform` (Freitext, höchstens 60 Zeichen). Gültig nur bei `sold` (`CHECK collection_entry_sale`, Beträge 0–10.000.000).
  Migration `0024_entry_sale` hängt die Spalten an, gefüllte Vorversion `after-0023.sqlite`, Test `src/core/db/entry-sale-migration.test.ts`.
  Leerer Preis heißt unbekannt (importierte Verkäufe tragen Preis und Plattform weiter in der Notiz), nie 0.
- Kommandos nur in `src/core/collection/sale.ts`, je eine `BEGIN IMMEDIATE`-Transaktion:
  - `sellEntry(ctx, id, quantity, sale)`: nur aktive Posten (`ENTRY_NOT_ACTIVE`); bei weniger als der ganzen Menge wird vorher geteilt
    (`splitEntry`, derselbe Besitz, gleicher Einstand je Stück), Gebühren gehören nur dem verkauften Teil.
  - `updateSale(ctx, id, sale)`: Preis, Währung, Gebühren, Plattform, Datum und Notiz eines verkauften Postens (`NOT_SOLD` sonst).
  - `unsellEntry(ctx, id)`: wieder `active` ohne Verkaufsfelder, Zusammenführen mit einem gleichen aktiven Posten (`mergeWithTwin` in
    `commands.ts`, dieselbe Regel wie beim Zurücksetzen einer Öffnung); Inhalt einer Öffnung verteilt danach neu.
  - Eingaben: Datum JJJJ-MM-TT höchstens morgen (`INVALID_SALE_DATE`), `INVALID_SALE_PRICE`, `INVALID_SALE_FEES`, `INVALID_CURRENCY`,
    `INVALID_PLATFORM`, `INVALID_NOTE`; Meldungen DE/EN, Formularfelder `saleDate`, `salePrice`, `saleFees`, `salePlatform`.
- `updateEntry` an einem verkauften Posten ändert nur die Notiz; jedes andere geänderte Feld ist `ENTRY_SOLD`.
- Öffnungen: verkaufter Inhalt behält seinen Einstand eingefroren und zählt in `distributeSync` wie ein Preis von Hand (abgezogen, nie
  verteilt, nie geteilt). Feste Einstände (eingefrorene Verkäufe und Preise von Hand) tiefer unter geöffnetem Inhalt gehen vor der
  Verteilung auf jeder Ebene ab und kommen zum Anteil dieses Inhalts hinzu (`fixedBelow`, so wie die Verteilung darunter sie abzieht):
  die Summe der Blätter bleibt der Einstand der obersten Öffnung.
  Ausnahmen: die erste Verteilung des Konto-Imports (`initial`) gibt auch verkauftem Inhalt seinen Anteil, ebenso einmal ein aus „Zu
  klären“ als verkauft zugeordneter Inhalt (`fresh` über `addOpeningContentSync`).
  `resetOpening` mit verkauftem Nachfahren (ganzer Unterbaum) lehnt ab (`OPENING_HAS_SALES`); erst „Doch nicht verkauft“.
- **Gewinn** (`saleResult` in `sale.ts`): Erlös = Preis × Stück − Gebühren in der Verkaufswährung; Gewinn = Erlös − Kaufpreis × Stück nur
  bei gleicher Währung und bekanntem Einstand, nie umgerechnet, nie 0 als Ersatz.
- **Leser** (`repo/list.ts`, nur eigenes Konto, Status `sold` genannt): `listEntryRows(ctx, { …, archive: true, archiveStatus: 'sold' | 'opened' | 'ordered' })`
  filtert das Archiv; jede verkaufte Zeile trägt `sale` (Felder, Erlös, Einstand, Gewinn). `salesSummary(ctx)` für die Kachel: je
  Verkaufswährung Anzahl, Erlös, Gewinn gesamt und im laufenden Jahr (`status_at`, Jahr nach `TZ`; `null` ohne einen Gewinn),
  dazu `withoutPrice` und `withoutProfit` (Einstand fehlt oder andere Währung). Verkäufe zählen nie in Wert, Tagesstand oder Fortschritt.
  Tests: `src/core/collection/profit.test.ts`, Isolation in `repo/list.isolation.test.ts`.
- **Oberfläche:** Server Actions in `src/app/_lib/sale-actions.ts` (`sellEntryAction`, `updateSaleAction`, `unsellEntryAction`, alle
  `userAction`; Formular über `saleFromForm` in `collection-view.ts`). Dialoge in `src/components/app/sale-dialogs.tsx`, eingehängt in
  `EntryActions` (Prop `sale`): am aktiven Posten „Verkaufen“ (Stückzahl nur bei Menge > 1), am verkauften „Verkauf bearbeiten“ und
  „Doch nicht verkauft“ statt „Bearbeiten“. Archiv-Ansicht über `?archiv=1|geoeffnet|verkauft` (`components/app/archive-view.ts`, Filter
  „Ansicht“); die verkaufte Zeile nennt Datum, Plattform, Erlös und Gewinn bzw. den Grund ohne Gewinn. Übersicht: Kachel „Verkäufe“
  (`sales-tile.tsx`) aus `salesSummary`, auch ohne aktiven Posten; `NothingYet` nur ohne aktive und ohne verkaufte Posten.
  E2E: `e2e/sale.spec.ts` (Konto `verkaufen@example.test`).
- Tests: `src/core/collection/sale.test.ts` (mit und ohne Teilung, Grenzen, Bearbeiten, Zurücknehmen, Öffnung mit verkauftem Inhalt,
  fremdes Konto), Import mit verkauftem Inhalt in `src/core/exchange/import.test.ts`.

## Status „bestellt“ (Spec CSV, Bestellt, Abschlag §2)

- `collection_entry.status` und `import_pending.status` kennen `ordered`: gekauft, aber noch nicht da. `status_at` ist das Bestelldatum (Kaufdatum, sonst heute; folgt beim Bearbeiten dem Kaufdatum). Migration `0026_entry_ordered` baut beide Tabellen wegen des `CHECK` neu auf,
  von Hand ergänzt um den Standard von `owned_since`, den drizzle-kit nicht kennt; gefüllte Vorversion `after-0025.sqlite`, Test `src/core/db/entry-ordered-migration.test.ts` (auch Spaltendefinitionen, Indizes, Fremdschlüssel). `CHECK collection_entry_ordered`: keine Öffnungsherkunft.
- Leser zählen nur `active`, also fehlt `ordered` in Wert, Tagesstand, Listen, Rückblick, Fortschritt, Prüfen, Suche und Addon-Liste. Das Archiv ohne Filter (`archive: true`) nennt `opened` und `sold`, die bestellten Posten nur `archiveStatus: 'ordered'`.
  Die Dublettenprüfung beim Import zählt `ordered` mit (Notiz „(bestellt)“).
- `addEntry(ctx, input, { ordered: true })`: eigene Zeile, nie zusammengeführt. `arriveEntry(ctx, id, quantity)` in `commands.ts`: aktiv, Besitz beginnt heute, Kaufpreis und -datum bleiben; bei einer Teilmenge teilt `splitEntry` wie beim Teilverkauf, der Rest bleibt bestellt;
  ein gleicher aktiver Posten nimmt die Stück auf (`mergeWithTwin`). `NOT_ORDERED` an anderen Posten. `assignPending(ctx, id, { ordered })` entscheidet beim Zuordnen, ohne Angabe bleibt der Status der Zeile; geöffnete und verkaufte Zeilen: `ENTRY_NOT_ACTIVE`.
- Verweigert (`ENTRY_NOT_ACTIVE`): Öffnen, Verkaufen, Foto freigeben (`requestPhotoRelease`). Bearbeiten und Löschen gehen.
- `orderedSummary(ctx)` in `repo/list.ts` für die Kachel: Stück, Summe der Kaufpreise je Währung, Stück ohne Preis. Tests: `src/core/collection/ordered.test.ts`, `src/core/exchange/ordered-exchange.test.ts`, Oberfläche: [Oberfläche](oberflaeche.md#csv-import-bestellt-bewertung).

## Abschlag je Zustand und Sprache (Spec CSV, Bestellt, Abschlag §3)

- Standard aus. Tabelle `account_value_rule` (`user_id`, `kind` `condition|language`, `key`, `percent` 0–100) und `user_preference.value_rules_on`; Migration `0027_value_rules`, gefüllte Vorversion `after-0026.sqlite`, Test `src/core/db/value-rules-migration.test.ts`.
  Zugriff nur über `src/core/pricing/repo/value-rules.ts`; Kern `src/core/pricing/value-rules.ts` (`getValueRules`, `saveValueRules`, Export und Wiederherstellen, Vorbelegung MT 100, NM 100, EX 85, GD 70, LP 55, PL 40, PO 25; Sprache 100). Ohne Zeile 100 %. Sprachen prüft der Kern gegen die Manifeste in ihrer Schreibung (`zh-Hans`), dazu beim Speichern die Sprachen im Bestand und beim Wiederherstellen die der Posten in der Datei.
- **Eine Stelle:** `valueDiscount` in `pricing/value.ts`: Faktoren multipliziert, kaufmännisch auf Minor je Stück gerundet. Wirkt nur in `collectionValueSync` (damit in Summen, Tagesstand ab dem Einschalten, Bestandszeilen, Sortierung und Differenz) und `marketCompareSync` (Top und Flop),
  nur auf den Marktwert von Karten. Nicht auf Sealed, Kaufpreis-Ersatz, Einstand, Katalogpreise, Preisverlauf, Wunschliste, Kosten bis vollständig, Verkäufe.
- `marketUnitsAtSync` bleibt **ohne Abschlag**: Es ist das Verteilungsgewicht in `distribution.ts`; die Einstellung ändert gespeicherte Einstände nie, auch nicht beim erneuten Verteilen.
- `ValuedEntry.discount` (`marketMinor`, `percent`) nur bei einem Faktor unter 100 %; `ValueSummary.valueRulesOn` nur, wenn eingeschaltet. Ausgeschaltet bleiben alle Beträge und Felder gleich.
- Vergangene Tagesstände bleiben; das Einschalten ist ein Sprung im Verlauf, das Diagramm markiert ihn nicht (Hinweis in der Einstellung). Tests: `src/core/pricing/value-rules.test.ts`, `repo/value-rules.isolation.test.ts`.

## Grading (Spec Grading)

- `collection_entry.grade_company`, `grade_label`, `grade_cert`, alle nullable; leer heißt roh. Migration `0028_entry_grading` mit `CHECK` `collection_entry_grade`, gefüllte Vorversion `after-0027.sqlite`, Test `src/core/db/entry-grading-migration.test.ts`.
- Regeln im Kern: `gradeOf` und `validateTraits` in `collection/rules.ts`, Firmenliste und Kennzeichen in `collection/grading.ts` (ohne Server-Importe, die Oberfläche nutzt dieselben). Firma aus `PSA|BGS|CGC|SGC|TAG|ACE|other` (`INVALID_GRADE_COMPANY`), Note bis 12 Zeichen (`INVALID_GRADE_LABEL`), Zertifikat bis 30 (`INVALID_GRADE_CERT`), Firma und Note nur zusammen, Zertifikat nur mit Firma (`INVALID_GRADE`), nur Karten (`NOT_GRADABLE`). Die Note ist freier Text, gerechnet wird damit nie; aus dem Zertifikat entsteht kein Link und kein Abruf.
- Ein gegradeter Posten ist ein eigener Stapel: Die drei Felder gehören zu `ENTRY_KEYS` (`commands.ts`), `twinKey` (`distribution.ts`) und `lineKey` (`opening-view-lines.ts`). Teilverkauf, Eingetroffen und Öffnungsinhalt behalten sie über `splitEntry`.
- **Wert:** Der Marktwert bleibt der der Rohkarte; die Quellen führen keine Preise je Note, einen eigenen Schätzwert gibt es nicht. `valueDiscount` in `pricing/value.ts` lässt bei gegradeten Posten den Faktor je Zustand aus, der je Sprache gilt weiter. `moverEntries` reicht `gradeCompany` an `marketCompareSync`. Einstand, Gewinn, Öffnen, Verkaufen und `marketUnitsAtSync` rechnen unverändert. Tests mit festen Sollbeträgen: `src/core/pricing/value-rules.test.ts`; Kern: `src/core/collection/grading.test.ts`.
- Filter: `listEntryRows` mit `graded: true` in SQL; `EntryRow.grade`. Nicht an `EntryFilter`: das stünde sonst Addons offen. Summen am Set-Kopf bleiben deshalb ungefiltert.

## Wunschliste (Spec Funktionspaket §1)

- Tabelle `wishlist_item` (Migration `0025_wishlist`, gefüllte Vorversion `after-0024.sqlite`, Test `src/core/db/wishlist-migration.test.ts`): nur Katalogobjekte, `variant` und
  `language` leer heißt „egal“ und zählt im eindeutigen Index als eigener Wert (`coalesce`, die Zeile im SQL ist von Hand: drizzle-kit zerlegt Ausdrücke im Index falsch). Fremdschlüssel
  aufs Objekt mit `ON UPDATE CASCADE` und `ON DELETE CASCADE`: Das Löschen eines lokalen Objekts (Rücknahme einer Beförderung) scheitert nie am Wunsch eines anderen Kontos.
- Zugriff nur über `src/core/collection/repo/wishlist.ts`; Kommandos und Ansicht in `src/core/collection/wishlist.ts` (`addWish` liefert bei einer Dublette den vorhandenen, `updateWish` meldet
  `WISH_EXISTS`, `toggleWish` entfernt alle Wünsche des Objekts, `addMissingToWishlist` eine Transaktion, `wishlistView`). Höchstens `WISHLIST_MAX` (5.000) je Konto (`WISHLIST_FULL`).
- Register-Alias: `applyCatalogAlias` hängt Wünsche um, älteste zuerst; bei einer Dublette bleibt der ältere. Merkmale, die das Ziel nicht kennt, werden „egal“; ein Wunsch blockiert nie einen Alias.
- „Fehlende auf die Wunschliste“ (`missingCards` in `browse.ts`, gleiche Regel wie der Filter „fehlend“): Basis legt je ganz fehlender Karte einen Wunsch ohne Variante an und lässt jede Karte mit
  irgendeinem Wunsch aus; Master je fehlender Variante einen mit dieser Variante und ersetzt dabei in derselben Transaktion einen Wunsch ohne Merkmale, Notiz und Zielpreis, damit die Summe die Karte nicht doppelt zählt; ein Wunsch mit Notiz, Sprache oder Zielpreis bleibt und zählt zusätzlich. `capped` zählt, was über die Grenze nicht mehr passt; ein ersetzter Wunsch gibt seinen Platz frei. Sind schon alle Varianten gewünscht, gibt es nichts zu ersetzen: Der Wunsch ohne Merkmale bleibt und zählt zusätzlich.
- Preise nur über den Summenmodus `admittedCatalogUnitsSync` (zugelassene Werte, dafür kennt er `kind: 'sealed'`): gewählte Variante genau deren Preis, ohne Ersatz; „egal“ der niedrigste je Währung,
  die Zeile nennt die Variante. Sprache ändert den Preis nicht. Summe je Währung über die ganze Filterauswahl, mit `unpriced`, nie 0 für einen fehlenden Preis. Hobby: keine Preise (`priceScope` unverändert).
- Angebots-Link: `wishProductLinks` in `pricing/link.ts`, wie im Bestand, ohne Mindestzustand und nur mit gewählter Sprache.
- Zielpreis: [Preis-Hinweise und Zielpreis](#preis-hinweise-und-zielpreis-spec-preis-hinweise).
- Export, Wiederherstellen und Ersetzen: [Export](addons-export.md#export-und-wiederherstellen-m4d). Oberfläche: [Oberfläche](oberflaeche.md#wunschliste-kalender-rückblick).
  Tests: `src/core/collection/wishlist.test.ts`, `wishlist-view.test.ts`, `repo/wishlist.isolation.test.ts`, `src/core/exchange/wishlist-exchange.test.ts`.

## Monatsrückblick (Spec Funktionspaket §4)

- `src/core/pricing/review.ts`. `monthReview(ctx, month, { today })`: Monatswert je Kontowährung = Mittel der Tageswerte aus `snapshotSeries` mit `days` von `monthDays` (laufender Monat bis heute), Lücken zählen
  nicht; Veränderung nur mit einem Stand im Vormonat, Prozent nur bei einem Vormonatswert über 0. Keine Zerlegung in Zugänge und Markt, nur `newEntries` (aktive Posten mit `owned_since` im Monat, Monat nach `TZ`,
  `newEntriesInMonth`) und `sales` (`monthSales` nach `status_at`, Regeln wie `salesSummary`). Auswahl: `snapshotMonths`, Standard der letzte abgeschlossene Monat; Monate vor 1970 gelten als ungültig (`validMonth`). `fallbackOnly`: kein Tag mit Marktanteil, der Privatmodus verdeckt den Wert. Für den Monatsbericht zusätzlich `marketMinor`, `marketChangeMinor`, `marketChangePercent` (nur Marktanteil) und `withFallback`.
- Nach Wiederherstellen und Konto-Import ist `owned_since` der Importtag: Der Importmonat zählt alles als neu, davor gibt es kein Top und Flop. Das gilt auch für ein umgezogenes Konto.
- `monthMovers(ctx, month, { today })`: Top und Flop je Währung, je drei, Karten und Sealed zusammen. Nur aktive Posten mit Katalogobjekt in eingeschaltetem Spiel, deren `owned_since` spätestens auf den Monatsanfang fällt.
  Vergleich über `marketCompareSync` in `value.ts`: derselbe Weg wie der Bestandswert (`unitPrice`, zugelassene Werte, Quellen-Reihenfolge, Sprache, Besitzbeginn), für beide Stichtage. Ergeben sie verschiedene Quellen, fällt der Posten weg.
  Beide Tage lesen in einer Lesesitzung (`PriceRead.atDay`, eine Lesetransaktion je Preisdatei), einmal je Seitenaufruf. Größentest `src/core/pricing/review-scale.test.ts`: 5.000 Posten unter 1 s
  (Nachweis). Tests: `src/core/pricing/review.test.ts`, `review-movers.test.ts`.

## Monatsbericht per Mail (Spec Monatsbericht)

Spec mit Plan, Nachweis. Die Zahlen sind die der Seite Monatsrückblick (`monthReview`, `monthMovers`), nie Beträge aus Kaufpreis, Einstand, Gewinn, Erlös, Gebühren oder Ersatz.

- **Daten:** Migration `0034_monthly_report`, gefüllte Vorversion `after-0033.sqlite`, Test `src/core/db/monthly-report-migration.test.ts`. `user_preference`: `monthly_report_on` (aus), `monthly_report_last` (`JJJJ-MM` des zuletzt erledigten Monats oder `null`). `monthly_report_token`: je Konto höchstens ein Abmeldelink, nur `token_hash` (SHA-256 eines 32-Byte-Zufallswerts, eindeutig); Nutzerdaten im Register, mit dem Konto gelöscht, nicht exportiert.
- **Einstellung:** `getMonthlyReport`, `saveMonthlyReport(ctx, { on }, { mail })` in `src/core/pricing/monthly-report.ts`. Der Wechsel von aus nach an setzt den Marker auf den Vormonat, wenn er leer oder älter ist: die erste Mail kommt am nächsten Monatsanfang. Speichern bei schon eingeschaltetem Bericht und Wiederherstellen in ein Konto mit eingeschaltetem Bericht lassen den Marker stehen. Ohne Mailweg (`createMailer` gibt `null`) nur ausschalten (`MAIL_NOT_CONFIGURED`). Repo `repo/monthly-report.ts` mit Isolationstest; über Konten hinweg nur `src/core/userdata/instance/monthly-report.ts` (Empfänger, Einlösen).
- **Job `monthly-report`:** `37 6 * * *` in `TZ`, über `workerQueue`, nur mit Mailweg registriert; beim Start nachgeholt nur, wenn seit dem letzten Termin kein Lauf gelang und ein Konto fällig ist. Fällig: Schalter an, Adresse bestätigt, Marker vor dem Vormonat (`defaultReviewMonth`); berichtet wird immer nur der Vormonat. Ohne Tagesstand keine Mail, der Monat gilt trotzdem als erledigt. Sonst erst verbuchen (Marker und neuer Token in einer Transaktion, `claimMonthlyReport`), dann senden mit `Idempotency-Key: monthly-report/<userId>/<Monat>` und 15 s Frist am Abbruchsignal des Jobs, 200 ms Abstand zwischen zwei Mails. Nur ein `MailError` nimmt die Verbuchung zurück (`releaseMonthlyReport`), der Token bleibt ersetzt; Frist, Abbruch oder Absturz lassen den Monat verbucht: höchstens einmal, im schlimmsten Fall fehlt ein Bericht. Ergebnis `{ sent, skipped, failed }`; mit `failed > 0` endet der Lauf als Fehler `MONTHLY_REPORT_FAILED`, ohne Adressen.
- **Text:** `monthlyReportText(review, movers, opts)` in `monthly-report-text.ts`, reine Funktion, Sprache des Kontos, Beträge wie die App (next-intl). Je Kontowährung nur der Marktanteil (`marketMinor`, Mittel der Marktanteile derselben Tage wie der Monatswert) und dessen Veränderung gegen den Marktanteil des Vormonats (`marketChangeMinor`), sonst „kein Vergleich“; ohne Marktanteil „kein Marktwert“. Enthält ein Tag des Monats oder Vormonats Kaufpreis-Ersatz (`withFallback`), steht „Nur Marktwerte, ohne Stücke ohne Marktpreis“ darunter. So fließt Ersatz in keinen genannten Betrag. Neue Posten und Verkäufe nur als Anzahl, je Währung bis zu drei Gewinner und Verlierer, Links zum Rückblick und zum Abmelden, eine Zeile Preisquellen mit Stand.
- **Abmelden:** Seite `/<locale>/monatsbericht/abmelden?token=…` (`(auth)/monthly-report/unsubscribe`), öffentlich, ändert nichts und zeigt nur ein Formular. `POST /api/monthly-report/unsubscribe` prüft `Origin`, `application/x-www-form-urlencoded` und 1 KiB, löst den Token in `BEGIN IMMEDIATE` ein (`DELETE … RETURNING`, Schalter aus) und leitet mit `status=done|invalid` zurück, ohne zu verraten, ob es das Konto gibt. Enge Ausnahme in `GUARD_EXEMPT` mit Import-Prüfung ([Oberfläche](oberflaeche.md)).
- Tests: `src/core/pricing/monthly-report.test.ts`, `monthly-report-job.test.ts`, `monthly-report-text.test.ts`, `repo/monthly-report.isolation.test.ts`, `src/app/api/monthly-report/unsubscribe/route.test.ts`, E2E `e2e/monthly-report.spec.ts`.

## Wert und Preise (M4b)

- Bestandsbewertung lädt Preisschlüssel über die vorhandene Stapelhilfe in Gruppen zu 500; Ausschlüsse mehrdeutiger Schlüssel
  bleiben je Quelle getrennt. Quellenschalter und Preiswerte gelten nur innerhalb derselben synchronen Berechnung.
  `listEntryRows` liefert diese Bewertung als `value` für Kopf und Set-Gruppen mit; Listenfilter auf Set, Grading und einzelnen
  Posten ändern diese Summen weiterhin nicht. Hinweise teilen sich einen Zeitzonenformatierer je Aufruf.
  Die Menüzähler für Korrekturen und Fotofreigaben beginnen bei den Vorschlägen, dann folgt das Katalogobjekt per Primärschlüssel.
  Messung und Regressionen.

- Preis-Guide-Vertrag in `src/core/modules/source-module.ts`, Download ausschließlich als Temp-Datei,
  stromweise Verarbeitung in `src/core/pricing/guide-file.ts`; kein Katalog-Cache für Preise. Quellen mit `requestBudget` nutzen
  den begrenzten Mehrfachabruf (`readText`/`readJson`) mit gemeinsamem Abstand und 24-Stunden-Budget im Kern.
- `src/core/pricing/import.ts` speichert den Umfang des Profils (`priceScope`: Hobby nur, was Posten der Instanz brauchen, mit
  Verlauf; Sammler dazu alle aktiven Reihen als aktueller Wert; Pro alle mit Verlauf; dazu Referenzfelder, [Preise](preise.md)) über `src/core/userdata/instance/pricing.ts`, in die Preisdatei des Spiels (`DATA_DIR/prices/<spiel>.sqlite`,
  nur bei Änderung; Umzug aus `price_point` und Schnittstellen: [Preise](preise.md)). Leere/0-Felder verwerfen ältere Werte.
  Fehler nutzen höchstens `PRICE_MAX_AGE_DAYS` (7) Tage alte erfolgreiche Stände; `off` sperrt Werte.
  Ein Fehler nach erfolgreichem Abruf am selben Tag erhält dessen `ok`, Punkte und Erfolgszeit;
  `last_attempted_at`/`last_error` halten den jüngsten Versuch fest. Ein erfolgreicher Wiederholungsabruf
  ersetzt Punkte und Erfolgszeit und löscht den jüngsten Fehlerhinweis.
- Job `price-sync`: 06:41 in `TZ`, Nachholen, gebündelte Worker-Aufgabe `prices`.
  Alle Worker-Aufgaben (`sync`, `package`, `prices`, `snapshot`) haben dieselbe Heap-Grenze von
  384 MiB (`worker-client.ts`); Speicher-Nachweis,
  Preisimport-Probe im M4b-Nachweis.
- Migration `0006_pricing`, gefüllte Vorversion `tests/fixtures/db/after-0005.sqlite`.
- Probe: `pnpm exec tsx scripts/probe.ts <spiel> prices /tmp/<spiel>-prices.json`.
  Genau ein Preis-Guide und eine Export-Produktliste, kein Vollabgleich; Ausgabe ohne Preise.
  Die begleitende Fixture ersetzt alle Zahlen außer IDs durch synthetische Werte.
- Nachweis: M4b Wert.
- Wert: `collectionValue(ctx, filter)` in `src/core/pricing/value.ts`; gesamt/Spiel/Ordner/Art,
  Marktanteile je Quelle, Kaufpreis-Ersatz, ohne Wert, Einstand und vergleichbare Differenz.
  Bei Hobby und Sammler zählt ein Marktwert erst ab dem ersten eigenen erfolgreichen Abruf nach `owned_since`, davor
  Kaufpreis-Ersatz bzw. ohne Wert (auch im Tagesstand); an Tagen mit gehaltenem Ausreißer zählt der 7- bzw. 30-Tage-Durchschnitt
  desselben Tages ([Preise](preise.md), Entscheid Oliver 25.10.2026).
  Je Posten Quelle, de/en-Attribution und Preisstand. Private eigene Produkte haben keinen Marktwert.
- Katalogpreise (Nachtrag Katalog-Ansicht, T2.4): ausschließlich `catalogPrices(ctx, itemIds)` in `value.ts`. Stückpreis
  für (kanonische Objekt-ID, Variante), die das Konto gerade besitzt (`ownedVariants` in `repo/values.ts`, Sealed mit
  Variante `''`), nach denselben Regeln wie im Bestand (`unitPrice`); bei Profil Sammler und Pro zusätzlich für fremde
  Kombinationen aus den Preis-Schlüsseln der aktiven Objekte (`catalogVariants`), mit dem aktuellen Stand der Preisdatei
  (`read.current`, nur am jüngsten `ok`-Abruf) — bei Hobby nur eigene. Kein Rückfall auf andere Varianten, kein
  Kaufpreis-Ersatz, ohne Marktpreis kein Eintrag; nie Verlauf oder Ausreißermarken. Eine spätere Preisstufe erweitert nur
  diese Funktion. Nachweis: `src/core/pricing/catalog-price.test.ts` (zwei Konten, [Preise](preise.md), T2.4).
- Set-Fortschritt (Spec Set-Fortschritt Teil A): `setProgress(ctx, { gameId, setIds, currencies? })` in
  `src/core/catalog/repo/browse.ts` zählt je Set Karten (wie `catalogSets`, eine Karte mit irgendeinem aktiven Posten) und das
  Master-Set als (Karte, Variante)-Paare aus `catalog_item.variants`, nur aktive eigene Posten. Kosten bis vollständig je
  angebotener Kontowährung: `cards` = günstigste Variante mit Preis je ganz fehlender Karte, `master` = jede fehlende Variante, je ein
  Stück; `{ minor, priced, unpriced, sources }`, `minor` `null` ohne einen Preis, Fehlende ohne Preis nie als 0; `sources` = Quelle,
  Währung und jüngster Abrufstand der gezählten Stückpreise, je Quelle einmal, für die Fußzeile. Bei Hobby statt Beträgen
  `{ hint: 'needs-collector' }`. Eine Abfrage je 500 Sets, ein Lauf über die Karten, keine Abfrage je Karte.
- Summenmodus: `admittedCatalogUnitsSync(ctx, combos, currencies)` in `value.ts`, nur ab Sammler (sonst `null`), Sealed mit `kind: 'sealed'` und Variante `''`. Preis-Schlüssel in
  Stapeln zu 500 (`loadPriceKeys`, Mehrdeutige über `ambiguousKeysOfItems`), alle Kombinationen in einer Lesesitzung, beliebig viele.
  Zugelassener Wert (`{ minor, source, priceDay }`): `read.current` des jüngsten Abrufs, darauf `decideOutlier` mit den Referenzen
  desselben Abrufs und dessen Schwelle (`read.outlierThreshold`, ohne Eintrag in älteren Dateien `priceOutlierThreshold`) — derselbe
  Wert wie die gespeicherte Zulassung bei Pro, auch nach einer neuen Schwelle ohne neuen Import, und bei Sammler auch für Reihen ohne Verlauf, ohne
  dass gespeicherte Zulassungen (nur für Reihen, die ein Bestand der Instanz braucht) fremden Besitz verraten. Quellen-Reihenfolge,
  -Schalter und Währung wie `unitPrice`, ohne Sprache und Besitz.
- Bestandsliste „nach Set“: `ENTRY_SORTS` enthält `set` (neuestes Set zuerst, ohne Datum und ohne Set zuletzt, im Set nach Nummer);
  `collectionValue(...).byCurrency[c].bySet[setId]` summiert je Set (`''` ohne Set) wie `byFolder`.
  Nachweise: `src/core/catalog/set-progress.test.ts`, `browse.isolation.test.ts` (zwei Konten), `collection/repo/list.test.ts`;
  Größenprobe `src/core/catalog/set-progress-scale.test.ts` (`pnpm test:scale`).
- `setPriceSourceOrder` überschreibt die Reihenfolge der Manifest-Regeln; nicht genannte Quellen
  folgen danach in Manifest-Reihenfolge. Quellen-Schalter verstecken sämtliche Werte ihrer Quelle.
  Wert-Repos lesen ausschließlich den Nutzer aus `ctx` und dessen Verbindung.
- Tagesstand: `snapshotAll(now)` im Worker (`snapshot`) liest den Starttag einmal in `TZ`.
  Pro Konto wird in einer Lesetransaktion bewertet und danach in einer kurzen Schreibtransaktion werden alle `job`-Gruppen des Tags
  ersetzt; ein `restored`-Tag sperrt das ganze Konto für diesen Tag (geprüft in der Schreibtransaktion). Scheitert ein Konto, zählt es
  als `failed` (ohne Konto-ID), die übrigen bekommen ihren Stand. Kontoaufzählung/Aufnahme über `userdata/instance/snapshot.ts`.
  Größenprobe: `src/core/collection/list-scale.test.ts` (`pnpm test:scale`, 50.000 Posten).
- Auslöser: Ende von `price-sync` und `collection-snapshot` um 22:53 in `TZ`, beide mit Nachholen
  nur für heute. Die gemeinsame Worker-Queue (`workerQueue`, auch `catalog-sync`) serialisiert sie und wird beim Stopp geleert.
- `snapshotSeries(ctx, { from, to, gameId?, kind? })`: höchstens 400 Kalendertage, fehlende Tage
  als Lücken; Quelle heute aus ersetzt alte Marktanteile mit damaligen Kaufpreisen, nie heutigen.
  Rohsummen bleiben gespeichert. Kaufpreis 0 zählt bei ausgeschalteter Quelle ohne Wert.
  Wird ein Quellenanteil ersetzt, ist `priceDay` der betroffenen Tagessumme `null`; gespeicherte
  Tage liegen nur aggregiert vor und lassen sich nicht sicher verbleibenden Quellen zuordnen.
  `cost_pieces` zählt die Stücke mit bekanntem Kaufpreis (geschenkt = 0 zählt mit); `costKnown` sagt, ob der Einstand
  eines Tages eine Angabe ist. Stände vor der Spalte (`null`) gelten mit Einstand 0 als unbekannt, nie als 0 €.
- `entryProductLinks(ctx, entryIds, sourceId?)` (höchstens 200 je Aufruf, fremde IDs fehlen) nutzt den Quellen-Vertrag `productLink`; Verkäuferland
  aus dem Konto, Sprache und Zustand aus dem Posten. Ein gelernter Pfad führt zum Produkt, sonst
  zur Suche. Nur eingeschaltete Quellen (`sourceEnabled`) liefern einen Link; ist die Quelle aus, fehlt er (`null`).
  Cardmarket-Parameter/Zuordnungen liegen ausschließlich im Quellen-Modul.
  Belege kommen aus CDX und öffentlicher API-Doku, ohne Produktseiten abzurufen.

- Unbekannte Quellen in wiederhergestellten Tagesständen gelten beim Lesen wie ausgeschaltet:
  damaliger Kaufpreis-Ersatz, Stücke ohne Kaufpreis ohne Wert, `source-off` und kein `priceDay`.
  Die gespeicherten Rohsummen bleiben unverändert. Ausnahme ist die reservierte Quelle `imported` (`src/core/pricing/imported.ts`,
  kein Quellen-Modul, der Modulvertrag lehnt die ID ab): Für sie gilt der gespeicherte Wert als Marktwert, `SnapshotDay.imported`
  markiert den Tag für die Fußzeile ([Wertverlauf übernehmen](#wertverlauf-übernehmen-spec-karten-3)).

## Wertverlauf übernehmen (Spec Karten §3)

- Einmaliger Import des Wertverlaufs aus einem Umzug (Entscheid Oliver 05.11.2026, einmalig je Konto): Befehl und Ablauf in
  Betrieb. Format und Prüfung nur in
  `src/core/exchange/value-history-import.ts`, ohne Wissen über die Herkunft; Schreiben über `snapshotDayState` und
  `insertImportedSnapshots` (`pricing/repo/snapshots.ts`, Isolationstest).
- Je Tag und Art (`card`, `sealed`) eine Zeile `collection_snapshot` mit `origin = restored` (damit `hasRestoredSnapshot` den Tag vor dem
  Tagesstand-Job schützt) und `sources = { imported: … }`; Zeilen mit Wert 0 und 0 Stück fallen weg, ein Wert ohne Stück ist ungültig.
  Geschrieben wird nur vor dem ersten eigenen Tag (erster Tag ohne `imported`); bestehende Tage bleiben (`existing`), spätere werden gezählt
  (`later`). `piecesWithoutValue = 0`, damit `snapshotSeries` den Wert nicht auf `null` setzt.
- Einstand: Die Datei kennt nur die Summe; `splitCost` verteilt sie nach Wertanteil, Rundungsrest auf Karten, bei Wertsumme 0 nach
  Stückzahl, sonst auf Karten. `costPieces` ist die Stückzahl, sobald ein Einstand da ist (Einstand 0 gilt so als bekannt), sonst `null`.
- Anzeige: Diagramm und Monatswert zeigen den gespeicherten Wert; Top und Flop kommen weiter nur aus Preisreihen. Ein Sprung am
  Übergang wird nicht geglättet. Rundlauf: Export und Wiederherstellen tragen die Tage samt Quelle, `--replace-import` lässt sie stehen,
  Konto löschen über das Register. Tests: `src/core/exchange/value-history-import.test.ts`, `value-history-import-cli.test.ts`.

## Preis-Hinweise und Zielpreis (Spec Preis-Hinweise)

Spec, Nachweis. Die App nennt die Bewegung, sie empfiehlt nichts. Kein Mailversand, kein Job, nichts wird gespeichert, kein Gelesen-Status.

- **Daten:** Migration `0029_price_alerts`, gefüllte Vorversion `after-0028.sqlite`, Test `src/core/db/price-alerts-migration.test.ts`. `user_preference`: `price_alerts_on` (aus), `price_alert_percent` (20, ganzzahlig 5–500), `price_alert_min_minor` (100, 1–10.000.000; gilt je Währung gleich), `CHECK user_preference_price_alerts`. `wishlist_item`: `target_minor` und `target_currency`, `CHECK wishlist_item_target` (nur zusammen, 1–10.000.000). Beide Tabellen werden neu aufgebaut.
- **Einstellung:** `getPriceAlertSettings`, `savePriceAlertSettings` in `src/core/pricing/alerts.ts` (Codes `INVALID_ALERT_PERCENT`, `INVALID_ALERT_MIN`), Repo `repo/price-alerts.ts` mit Isolationstest.
- **Berechnung:** `priceAlerts(ctx, { today, timezone? })`, einmal je Aufruf von Übersicht und Hinweis-Seite. Ist der Schalter aus, liest sie nur die Einstellung. Sonst aktive Posten aus `moverEntries`, deren `owned_since` spätestens auf den Anfangstag fällt (heute minus 7 Tage, `PRICE_ALERT_DAYS`), je Kontowährung über `marketCompareSync` wie im Rückblick: dieselbe Quelle an beiden Tagen, zugelassene Werte, Abschlag und Grading wie im Wert, Altersregel aus `store/read.ts` (fehlt der Abruf am Stichtag, gilt der letzte im erlaubten Alter; sonst kein Hinweis, nie 0). Grenze je Stück, beide müssen erreicht sein, verglichen in ganzen Zahlen, damit genau an der Grenze zählt. Ein Anfangswert von 0 nach dem Abschlag hat keine Prozentbasis und gibt keinen Hinweis. Ergebnis je Währung `up` und `down`, nach Betrag sortiert, nie über Währungen addiert; `count` zählt Zeilen samt erreichter Zielpreise. Hobby geht, eigene Posten haben Verlauf.
- **Zielpreis:** `updateWish` nimmt `targetMinor` und `targetCurrency`: beide `null` entfernt, ohne Angabe bleibt der gespeicherte, halbe oder falsche Angabe `INVALID_TARGET`. Die Währung ist eine Kontowährung oder die schon gespeicherte (`INVALID_CURRENCY`) und bleibt beim Wechsel der Kontowährungen und beim Wiederherstellen. `wishlistView` liefert je Zeile `target` (`priceMinor` in der Währung des Ziels, auch wenn das Konto sie nicht mehr führt; ohne Preis `null`, `reached` am Ziel oder darunter) und `catalogPrices`; `reached: true` filtert, die Summen folgen dem Filter. `reachedWishTargetsSync` liefert den Block der Hinweis-Seite und liest ohne Zielpreis keinen Preis. Bei Hobby fehlen die Preise, also auch der Hinweis.
- Größentest `src/core/pricing/alerts-scale.test.ts`: 5.000 Posten und 5.000 Zielpreise unter 1 s (Grenze über `scaled`). Tests: `src/core/pricing/alerts.test.ts`, `src/core/collection/wishlist-target.test.ts`.
