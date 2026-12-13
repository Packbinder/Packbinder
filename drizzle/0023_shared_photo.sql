-- Sealed automatisch (Spec Bilder B1d): Anträge auf Fotofreigabe (Nutzerdaten), freigegebene Fotos und der Produktcache einer
-- Bildquelle (Instanzdaten); alle beginnen leer.
CREATE TABLE `catalog_shared_photo` (
	`item_id` text PRIMARY KEY NOT NULL,
	`hash` text NOT NULL,
	`file` text NOT NULL,
	`confirmed_at` text NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `source_product` (
	`source` text NOT NULL,
	`game_id` text NOT NULL,
	`external_id` text NOT NULL,
	`image_ref` text NOT NULL,
	`name_key` text NOT NULL,
	`group_id` text NOT NULL,
	`group_name` text,
	`group_code` text,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`source`, `game_id`, `external_id`)
);
--> statement-breakpoint
CREATE INDEX `source_product_name` ON `source_product` (`source`,`game_id`,`name_key`);--> statement-breakpoint
CREATE TABLE `source_product_group` (
	`source` text NOT NULL,
	`game_id` text NOT NULL,
	`group_id` text NOT NULL,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`source`, `game_id`, `group_id`)
);
--> statement-breakpoint
CREATE TABLE `photo_release` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`hash` text NOT NULL,
	`file` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `photo_release_item` ON `photo_release` (`item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `photo_release_user_id_item_id_unique` ON `photo_release` (`user_id`,`item_id`);