# Gefüllte Ausgangsdatenbanken

Jeder Meilenstein, der App-Migrationen hinzufügt, legt eine gefüllte Datenbank im Stand davor
als Fixture ab und committet sie mit (`.gitignore` nimmt `tests/fixtures/db/*.sqlite` von `*.sqlite` aus; Prüfung:
`git archive HEAD | tar -t` listet die Datei). Der Fixture-Test migriert alle App-Fixtures bis zum aktuellen Stand.

`after-0000.sqlite` gehört zur künstlichen Reihe `../migrations-three/`: `0000_items` ist
committet (Drizzle-Journal mit Zeitstempel 1000 und SHA-256 der SQL-Datei), `items` enthält drei
Zeilen (`id` 1–3, Namen „Fixture 1“ bis „Fixture 3“). `price` und Index fehlen noch.
Die zweite und dritte Migration müssen gemeinsam committen oder gemeinsam zurückrollen.
Alle Inhalte sind synthetisch, keine Nutzer- oder Katalogdaten.

`after-instance-meta.sqlite` ist der gefüllte App-Stand nach M1 Task 2, vor `0001_job_run`.
`instance_meta` enthält `fixture=preserved`; der Test prüft den Erhalt beim Upgrade.

`after-0001.sqlite` ist der gefüllte App-Stand nach `0001_job_run`, vor `0002_auth` (M2).
`job_run` enthält eine Zeile (`job_id=fixture`, `message=preserved`); der Test prüft den Erhalt
und dass danach die Auth-Tabellen `user`, `session`, `account`, `verification` existieren.

`after-0002.sqlite` enthält den App-Stand nach M2 mit einem synthetischen Admin-Konto
(`fixture@example.test`, ohne Passwort und Sitzung). Der Upgrade-Test erhält das Konto.

`after-0003.sqlite` ist eine mit Drizzles `migrate()` erzeugte M3a-Datenbank. Sie enthält ein
synthetisches Spiel, Set, Karte, Schlüssel, Preis-Schlüssel (keine Preise), Alias und drei
Kandidaten, davon offene Karten- und Sealed-Datensätze im alten Format. Der Migrationstest
vergleicht jede bisherige Spalte; die Vertragstests prüfen später die Kandidaten-Aufrüstung.

`after-0004.sqlite` enthält den gefüllten Stand vor M4a: alle synthetischen Katalogzeilen aus
`after-0003.sqlite`, migriert bis `0004_catalog_pattern`, sowie ein synthetisches Admin-Konto
(`m4@example.test`, ohne Passwort/Sitzung). Der Bestandstest erhält alle alten Zeilen und
die bisherigen Journalzeilen und prüft die neuen, zunächst leeren Bestandstabellen.
Die Fixture bleibt bewusst auf der Vorversion ohne M4a-Spalten. Der Upgrade-Test prüft
zusätzlich `via_own_product_id` als nullable Herkunftsverweis, den Standard `null` bei direkter
Anlage und `ON DELETE SET NULL` beim Entfernen des eigenen Produkts. Die noch unveröffentlichte
Migration `0005_collection` enthält diese Spalte; eine zusätzliche M4a-Migration gibt es nicht.

`after-0005.sqlite` enthält den gefüllten Stand vor M4b einschließlich Bestand: ein synthetisches
eigenes Sealed-Produkt und einen Posten mit drei Stücken zu je 1234 Minor. Der Upgrade-Test
erhält alle bisherigen Tabellen und Journalzeilen beim Übergang zu `0006_pricing`.

`after-0006.sqlite` enthält den gefüllten M4b-Stand vor M4c: dieselben synthetischen
Katalog-, Konto- und Bestandszeilen wie `after-0005.sqlite`, migriert bis `0006_pricing`.
Der Alias-Migrationstest erhält sämtliche alten Zeilen und Journalzeilen beim Übergang
zu `0007_catalog_alias`. Der eindeutige Druckindex gilt danach nur für aktive Karten,
damit die stillgelegte Alias-ID die weitere Aktualisierung ihres Ziels nicht blockiert.

`after-0007.sqlite` enthält den gefüllten M4c-Stand vor M4d, einschließlich
`0007_catalog_alias`. Alle bisherigen Zeilen und Journal-Einträge bleiben beim Upgrade
auf `0008_addons` erhalten; `own_product.restored_item` beginnt als `null` und erhält
später vollständige Metadaten unbekannter Karten/Sets beim Wiederherstellen. Das Test-Addon migriert seine synthetische Tabelle gesondert;
v0.1 liefert keine Addon-Tabelle im Image aus.

`after-0008.sqlite` enthält den gefüllten M4d-Stand vor `0009_snapshot_cost_pieces` (M5b1): `after-0007.sqlite`,
migriert bis `0008_addons`, dazu ein synthetischer Tagesstand des Fixture-Kontos (`fixture-m4`, Sealed, drei Stücke,
Einstand 0). Der Upgrade-Test erhält alle Zeilen; die neue Spalte `cost_pieces` beginnt als `null`, und der alte Stand
mit Einstand 0 gilt danach als „unbekannt“, nicht als 0 €.

`after-0009.sqlite` enthält den gefüllten M5b1-Stand vor `0010_own_product_rejected` (M5c2): `after-0008.sqlite`, migriert
bis `0009_snapshot_cost_pieces`. Der Upgrade-Test erhält alle Zeilen; die neue Spalte `own_product.rejected_at` beginnt als
`null`, das synthetische eigene Produkt bleibt offen.

`after-0010.sqlite` enthält den gefüllten M5c2-Stand vor `0011_themes` (M5d): `after-0009.sqlite`, migriert bis
`0010_own_product_rejected`. Der Upgrade-Test erhält alle Zeilen; `user_theme` und `user_preference` beginnen leer, und
`user_preference.mode` nimmt nur `light`, `dark` oder `system` an.

`after-0011.sqlite` enthält den gefüllten M5d-Stand vor dem Umzug der Preise in Preisdateien (Preise Teil 1): `after-0010.sqlite`,
migriert bis `0011_themes`, dazu für `demo-game` einen zweiten Preis-Schlüssel (`demo-source`/`d-1`), einen Posten des
Fixture-Kontos mit zwei Stücken zu 500 Minor, `price_fetch` für zwei Quellen über sechs Tage (ok, Fehler, `off`, ok mit
gescheitertem Wiederholungsabruf) und neun synthetische `price_point`-Zeilen mit Fehlstellen (ok-Tag ohne Punkt) und einem
verwaisten Punkt ohne Preis-Schlüssel. Der Umzugstest prüft gleiche Werte an jedem alten Tag vor und nach dem Umzug.

`after-0011.sqlite` ist zugleich die gefüllte Vorversion für `0012_owned_since` (Preise Teil 2): Der Upgrade-Test
(`src/core/db/owned-since-migration.test.ts`) erhält alle Zeilen; `collection_entry.owned_since` bekommt je Posten den Zeitpunkt der
Migration (nie `created_at`; ein vorher wiederhergestellter Posten mit `created_at` 2020 sieht danach keinen alten Verlauf),
eine roh ohne Wert eingefügte Zeile den Standard `9999-12-31T00:00:00.000Z` (gibt nie Verlauf frei).

`after-0012.sqlite` enthält den gefüllten Stand nach Preise Teil 2 vor `0013_setup_marker` (Preise Teil 3): `after-0011.sqlite`,
migriert bis `0012_owned_since`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/setup/setup-migration.test.ts`) erhält alle Zeilen;
weil die Fixture ein Konto hat, gilt die Instanz danach als eingerichtet (`setup_completed_at` = Zeitpunkt der Migration) und zeigt
den Hinweis „Neu: Preisumfang wählen“ (`setup_profile_notice`). Die übrigen Upgrade-Tests nehmen genau diese zwei Schlüssel aus
ihrem Vergleich von `instance_meta`. Eine frische Datenbank ohne Konto bleibt uneingerichtet.

`after-0013.sqlite` enthält den gefüllten Stand nach Preise Teil 3 vor `0014_currencies` (Preise Teil 4): `after-0012.sqlite`, migriert
bis `0013_setup_marker`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/currency-migration.test.ts`) erhält alle Zeilen; Kaufpreise
bleiben EUR, alte Tagesstände bekommen `currencies = null` (gelten als EUR), `account_currency` beginnt leer (Vorbelegung nach Land),
und `catalog_price_key_lookup` existiert.

`after-0014.sqlite` enthält den gefüllten Stand nach Preise Teil 4 vor `0015_own_product_review_hold` (Umzug aus PKMN Studio, Teil 1):
`after-0013.sqlite`, migriert bis `0014_currencies`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/review-hold-migration.test.ts`)
erhält alle Zeilen; `own_product.review_held_at` beginnt als `null`, bestehende eigene Produkte bleiben prüfbar.

`after-0015.sqlite` enthält den gefüllten Stand nach Umzug Teil 1 vor `0016_ideas` (Plan Umzug I1): `after-0014.sqlite`, migriert bis
`0015_own_product_review_hold`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/ideas-migration.test.ts`) erhält alle Zeilen; `idea`,
`idea_proposal` und `idea_vote` beginnen leer, der Schalter `ideas:enabled` fehlt (Ideen aus).

`after-0016.sqlite` enthält den gefüllten Stand nach Ideen (Plan Umzug I1) vor `0017_entry_status` (Plan Öffnen O1): `after-0015.sqlite`,
migriert bis `0016_ideas`, ohne weitere Zeilen (zwei Posten). Der Upgrade-Test (`src/core/db/entry-status-migration.test.ts`) erhält alle
Zeilen; jeder Posten wird `active` ohne Datum, Herkunft und „von Hand“, `owned_since` behält seinen Standard. Die Datenbank lehnt einen
unbekannten Status und einen Selbstverweis ab; der Verweis auf einen gelöschten Eltern-Posten wird leer (`ON DELETE SET NULL`).

`after-0017.sqlite` enthält den gefüllten Stand nach Öffnen (Plan Öffnen O1) vor `0018_import_manifest` (Plan Öffnen B2): `after-0016.sqlite`,
migriert bis `0017_entry_status`, ohne weitere Zeilen (zwei Posten). Der Upgrade-Test (`src/core/db/import-manifest-migration.test.ts`)
erhält alle Zeilen; ein vorhandener Konto-Zustand behält seinen Marker und bekommt kein Manifest (`import_manifest` = `null`), wie ein
Import vor B2.

`after-0018.sqlite` enthält den gefüllten Stand nach Öffnen (Plan Öffnen B2) vor `0019_import_pending` (Nachtrag Abgleich K2):
`after-0017.sqlite`, migriert bis `0018_import_manifest`, ohne weitere Zeilen (zwei Posten). Der Upgrade-Test
(`src/core/db/import-pending-migration.test.ts`) erhält alle Zeilen; `import_pending` beginnt leer und lehnt einen unbekannten Status
und eine negative Menge ab.

`after-0019.sqlite` enthält den gefüllten Stand nach dem Nachtrag Abgleich vor `0020_order_import_key` (Spec Bestellungen P1):
`after-0018.sqlite`, migriert bis `0019_import_pending`, dazu eine synthetische Zeile der Liste „Zu klären“ des Fixture-Kontos. Der
Upgrade-Test (`src/core/db/order-import-key-migration.test.ts`) erhält alle Zeilen; `order_import_key` beginnt leer, nimmt je Konto eine
Kennung nur einmal und nur zu einem vorhandenen Konto.

`after-0020.sqlite` enthält den gefüllten Stand nach den Bestellungen (Plan P1) vor `0021_image_ref` (Spec Bilder B1b): `after-0019.sqlite`,
migriert bis `0020_order_import_key`, ohne weitere Zeilen (ein Set mit einer Karte). Der Upgrade-Test
(`src/core/db/image-ref-migration.test.ts`) erhält alle Zeilen; `catalog_item.image_ref` beginnt leer und jedes Set mit
`details_version` 0, damit der nächste Katalog-Lauf die Kartendaten samt Bildverweisen vollständig nachlädt.

`after-0021.sqlite` enthält den gefüllten Stand nach Bilder B1 vor `0022_entry_photo` (Spec Bilder B4): `after-0020.sqlite`, migriert bis
`0021_image_ref`, ohne weitere Zeilen (zwei Posten). Der Upgrade-Test (`src/core/db/entry-photo-migration.test.ts`) erhält alle Zeilen;
`entry_photo` und `photo_restore` beginnen leer, ein Foto fällt mit seinem Posten weg (`ON DELETE CASCADE`).

`after-0022.sqlite` enthält den gefüllten Stand nach Bilder B4 vor `0023_shared_photo` (Spec Bilder B1d): `after-0021.sqlite`, migriert bis
`0022_entry_photo`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/shared-photo-migration.test.ts`) erhält alle Zeilen;
`photo_release`, `catalog_shared_photo`, `source_product` und `source_product_group` beginnen leer.

`after-0023.sqlite` enthält den gefüllten Stand nach Bilder B1d vor `0024_entry_sale` (Spec Verkaufen §1): `after-0022.sqlite`, migriert bis
`0023_shared_photo`, dazu ein synthetischer verkaufter Posten wie aus dem Konto-Import (Preis nur in der Notiz). Der Upgrade-Test
(`src/core/db/entry-sale-migration.test.ts`) erhält alle Zeilen; die Verkaufsfelder beginnen leer und gelten nur bei `sold`.

`after-0024.sqlite` enthält den gefüllten Stand nach Verkaufen vor `0025_wishlist` (Spec Wunschliste §1): `after-0023.sqlite`, migriert bis
`0024_entry_sale`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/wishlist-migration.test.ts`) erhält alle Zeilen; `wishlist_item` beginnt leer.

`after-0025.sqlite` enthält den gefüllten Stand nach der Wunschliste vor `0026_entry_ordered` (Spec Bestellt §2): `after-0024.sqlite`, migriert bis
`0025_wishlist`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/entry-ordered-migration.test.ts`) erhält alle Zeilen; Posten und „Zu klären“ werden wegen des neuen `CHECK`
neu aufgebaut, Indizes und Verweise anderer Tabellen (Foto, Herkunft) gelten weiter, `ordered` trägt keine Öffnungsherkunft.

`after-0026.sqlite` enthält den gefüllten Stand nach dem Status „bestellt“ vor `0027_value_rules` (Spec Abschlag §3): `after-0025.sqlite`, migriert bis `0026_entry_ordered`, dazu eine Wahl von Theme und Modus
des Fixture-Kontos. Der Upgrade-Test (`src/core/db/value-rules-migration.test.ts`) erhält alle Zeilen; `account_value_rule` beginnt leer, die vorhandene Wahl bekommt `value_rules_on = 0`.

`after-0027.sqlite` enthält den gefüllten Stand nach dem Abschlag vor `0028_entry_grading` (Spec Grading §1): `after-0026.sqlite`, migriert bis `0027_value_rules`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/entry-grading-migration.test.ts`) erhält alle Zeilen; alle Posten und Zeilen von „Zu klären“ bleiben roh, die neue Regel gilt als `CHECK`, und der Neuaufbau behält den Standard von `owned_since`, den drizzle-kit weglässt.

`after-0028.sqlite` enthält den gefüllten Stand nach dem Grading vor `0029_price_alerts` (Spec Preis-Hinweise §3): `after-0027.sqlite`, migriert bis `0028_entry_grading`, dazu ein synthetischer Wunsch des Fixture-Kontos. Der Upgrade-Test (`src/core/db/price-alerts-migration.test.ts`) erhält alle Zeilen; die Wahl von Theme und Modus bekommt die Hinweise aus mit den Vorbelegungen, der Wunsch keinen Zielpreis, beide Tabellen werden wegen des neuen `CHECK` neu aufgebaut, und der eindeutige Index mit `coalesce` gilt weiter.

`after-0029.sqlite` enthält den gefüllten Stand nach Preis-Hinweisen vor `0030_passkey`, aus `after-0028.sqlite` bis 0029 migriert. Der Upgrade-Test (`src/core/db/passkey-migration.test.ts`) erhält alle bisherigen Zeilen und prüft die neue, leere Passkey-Tabelle samt Fremdschlüsselprüfung.

`after-0030.sqlite` enthält den gefüllten Stand nach Passkeys vor `0031_email_verification`. Der Upgrade-Test erhält die Kontokennungen und bestätigt alle bestehenden Konten.

`after-0031.sqlite` enthält den gefüllten Stand nach dem Mailnachweis vor `0032_catalog_correction` (Spec Katalog korrigieren §6): `after-0030.sqlite`, migriert bis `0031_email_verification`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/catalog-correction-migration.test.ts`) erhält alle Zeilen; `catalog_correction` und `catalog_correction_proposal` beginnen leer, je Objekt und Feld gibt es höchstens eine Korrektur und je Konto, Objekt und Feld höchstens einen Vorschlag, und beide folgen einer neuen Objekt-ID.

`after-0032.sqlite` enthält den gefüllten Stand nach dem Korrigieren im Katalog vor `0033_pending_variant_hint` (Spec Fremd-Import §2): `after-0031.sqlite`, migriert bis `0032_catalog_correction`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/pending-variant-hint-migration.test.ts`) erhält alle Zeilen; die vorhandene Zeile in „Zu klären“ bleibt ohne Druck-Hinweis.

`after-0033.sqlite` enthält den gefüllten Stand nach dem Druck-Hinweis vor `0034_monthly_report` (Spec Monatsbericht §2.1): `after-0032.sqlite`, migriert bis `0033_pending_variant_hint`, ohne weitere Zeilen. Der Upgrade-Test (`src/core/db/monthly-report-migration.test.ts`) erhält alle Zeilen; die Wahl von Theme und Modus bekommt den Monatsbericht aus ohne erledigten Monat, `monthly_report_token` beginnt leer mit eindeutigem Hash je Konto.

`after-0034.sqlite` baut auf `after-0033.sqlite` auf, wendet `0034_monthly_report.sql`
an und ergänzt eine synthetische Idee `fixture-idea`. `idea-topics-migration.test.ts`
prüft alle bisherigen Spalten und Zeilen und die leere Themenliste nach `0035_idea_topics`.
