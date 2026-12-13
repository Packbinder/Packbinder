-- Status, Herkunft und „von Hand“ am Posten (Spec Öffnen §3). Spalten werden angehängt statt die Tabelle neu anzulegen: so bleiben
-- der Standard von `owned_since` (0012) und Verweise aus Addon-Tabellen unberührt. Bestand wird `active`, ohne Herkunft.
ALTER TABLE `collection_entry` ADD `status` text DEFAULT 'active' NOT NULL CONSTRAINT "collection_entry_status" CHECK(`status` IN ('active', 'opened', 'sold'));--> statement-breakpoint
ALTER TABLE `collection_entry` ADD `status_at` text;--> statement-breakpoint
ALTER TABLE `collection_entry` ADD `opened_from_entry_id` text REFERENCES `collection_entry`(`id`) ON UPDATE no action ON DELETE set null CONSTRAINT "collection_entry_origin" CHECK(`opened_from_entry_id` IS NULL OR `opened_from_entry_id` <> `id`);--> statement-breakpoint
ALTER TABLE `collection_entry` ADD `purchase_manual` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `collection_entry_opened_from` ON `collection_entry` (`opened_from_entry_id`);
