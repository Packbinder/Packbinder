-- Preis-Hinweise und Zielpreis (Spec Preis-Hinweise §3). Von Hand nach drizzle-kit: `INSERT … SELECT` nur mit den alten Spalten, der Index mit `coalesce` wie in 0025.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_wishlist_item` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`variant` text,
	`language` text,
	`note` text,
	`created_at` text NOT NULL,
	`target_minor` integer,
	`target_currency` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "wishlist_item_target" CHECK(("__new_wishlist_item"."target_minor" IS NULL) = ("__new_wishlist_item"."target_currency" IS NULL) AND ("__new_wishlist_item"."target_minor" IS NULL OR "__new_wishlist_item"."target_minor" BETWEEN 1 AND 10000000))
);
--> statement-breakpoint
INSERT INTO `__new_wishlist_item`("id", "user_id", "item_id", "variant", "language", "note", "created_at") SELECT "id", "user_id", "item_id", "variant", "language", "note", "created_at" FROM `wishlist_item`;--> statement-breakpoint
DROP TABLE `wishlist_item`;--> statement-breakpoint
ALTER TABLE `__new_wishlist_item` RENAME TO `wishlist_item`;--> statement-breakpoint
CREATE UNIQUE INDEX `wishlist_item_unique` ON `wishlist_item` (`user_id`,`item_id`,coalesce(`variant`, ''),coalesce(`language`, ''));--> statement-breakpoint
CREATE INDEX `wishlist_item_item` ON `wishlist_item` (`item_id`);--> statement-breakpoint
CREATE TABLE `__new_user_preference` (
	`user_id` text PRIMARY KEY NOT NULL,
	`theme_id` text,
	`mode` text DEFAULT 'system' NOT NULL,
	`value_rules_on` integer DEFAULT false NOT NULL,
	`price_alerts_on` integer DEFAULT false NOT NULL,
	`price_alert_percent` integer DEFAULT 20 NOT NULL,
	`price_alert_min_minor` integer DEFAULT 100 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "user_preference_mode" CHECK("__new_user_preference"."mode" IN ('light', 'dark', 'system')),
	CONSTRAINT "user_preference_price_alerts" CHECK("__new_user_preference"."price_alert_percent" BETWEEN 5 AND 500 AND "__new_user_preference"."price_alert_min_minor" BETWEEN 1 AND 10000000)
);
--> statement-breakpoint
INSERT INTO `__new_user_preference`("user_id", "theme_id", "mode", "value_rules_on") SELECT "user_id", "theme_id", "mode", "value_rules_on" FROM `user_preference`;--> statement-breakpoint
DROP TABLE `user_preference`;--> statement-breakpoint
ALTER TABLE `__new_user_preference` RENAME TO `user_preference`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
