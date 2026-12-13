-- Preise Teil 4 (Spec Preise §7.3, §7.5, §7.7): Kontowährung, Währungsanteile im Tagesstand (alte Stände ohne = EUR), Index für die
-- Mehrdeutigkeit von Preis-Schlüsseln. Kaufpreise bestehender Posten sind EUR (die Spalte gab es mit Standard `EUR` schon).
CREATE TABLE `account_currency` (
	`user_id` text PRIMARY KEY NOT NULL,
	`currencies` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "account_currency_list" CHECK(json_valid("account_currency"."currencies") AND json_type("account_currency"."currencies") = 'array' AND json_array_length("account_currency"."currencies") BETWEEN 1 AND 4)
);
--> statement-breakpoint
ALTER TABLE `collection_snapshot` ADD `currencies` text;--> statement-breakpoint
CREATE INDEX `catalog_price_key_lookup` ON `catalog_price_key` (`source`,`external_id`,`field`);--> statement-breakpoint
UPDATE `collection_entry` SET `purchase_currency` = 'EUR' WHERE `purchase_currency` IS NOT 'EUR';
