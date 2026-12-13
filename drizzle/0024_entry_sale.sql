-- Verkauf am Posten (Spec Verkaufen §1). Spalten werden angehängt statt die Tabelle neu anzulegen (wie 0017): Standard von
-- `owned_since` und Verweise aus Addon-Tabellen bleiben unberührt. Alle Posten beginnen ohne Verkaufsfelder; importierte Verkäufe
-- behalten Preis und Plattform in der Notiz. Die Prüfung erlaubt Verkaufsfelder nur bei `sold`.
ALTER TABLE `collection_entry` ADD `sale_minor` integer;--> statement-breakpoint
ALTER TABLE `collection_entry` ADD `sale_currency` text;--> statement-breakpoint
ALTER TABLE `collection_entry` ADD `sale_fees_minor` integer;--> statement-breakpoint
ALTER TABLE `collection_entry` ADD `sale_platform` text CONSTRAINT "collection_entry_sale" CHECK((`sale_minor` IS NULL OR `sale_minor` BETWEEN 0 AND 10000000) AND (`sale_fees_minor` IS NULL OR `sale_fees_minor` BETWEEN 0 AND 10000000) AND (`status` = 'sold' OR (`sale_minor` IS NULL AND `sale_currency` IS NULL AND `sale_fees_minor` IS NULL AND `sale_platform` IS NULL)));
