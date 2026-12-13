-- Wunschliste (Spec Wunschliste §1): nur Katalogobjekte, je Konto eindeutig; `NULL` bei Variante und Sprache heißt „egal“. Beginnt leer.
CREATE TABLE `wishlist_item` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`variant` text,
	`language` text,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wishlist_item_unique` ON `wishlist_item` (`user_id`,`item_id`,coalesce(`variant`, ''),coalesce(`language`, ''));--> statement-breakpoint
CREATE INDEX `wishlist_item_item` ON `wishlist_item` (`item_id`);