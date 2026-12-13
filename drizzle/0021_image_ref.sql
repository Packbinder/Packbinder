-- Bildverweis der Quelle (Spec Bilder B1b); die URL baut nur das Quellen-Modul. Sets mit `details_version` 0 lädt der nächste
-- Katalog-Lauf vollständig neu und holt so die Verweise nach.
ALTER TABLE `catalog_item` ADD `image_ref` text;--> statement-breakpoint
ALTER TABLE `catalog_set_import` ADD `details_version` integer DEFAULT 0 NOT NULL;