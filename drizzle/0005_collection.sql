CREATE TABLE `account_rate` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`window` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `window`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `account_state` (
	`user_id` text PRIMARY KEY NOT NULL,
	`restored_export_id` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `catalog_confirmation` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`subject_kind` text NOT NULL,
	`subject_id` text NOT NULL,
	`created_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_confirmation_user_id_subject_kind_subject_id_unique` ON `catalog_confirmation` (`user_id`,`subject_kind`,`subject_id`);--> statement-breakpoint
CREATE TABLE `catalog_link` (
	`item_id` text NOT NULL,
	`source` text NOT NULL,
	`path` text NOT NULL,
	`learned_at` text NOT NULL,
	PRIMARY KEY(`item_id`, `source`),
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `collection_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text,
	`own_product_id` text,
	`via_own_product_id` text,
	`quantity` integer NOT NULL,
	`language` text NOT NULL,
	`variant` text,
	`condition` text NOT NULL,
	`purchase_minor` integer,
	`purchase_currency` text DEFAULT 'EUR' NOT NULL,
	`purchase_date` text,
	`folder_id` text,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action,
	FOREIGN KEY (`own_product_id`) REFERENCES `own_product`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`via_own_product_id`) REFERENCES `own_product`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`folder_id`) REFERENCES `collection_folder`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "collection_entry_reference" CHECK(("collection_entry"."item_id" IS NULL) <> ("collection_entry"."own_product_id" IS NULL)),
	CONSTRAINT "collection_entry_quantity" CHECK("collection_entry"."quantity" BETWEEN 1 AND 10000),
	CONSTRAINT "collection_entry_purchase" CHECK("collection_entry"."purchase_minor" IS NULL OR "collection_entry"."purchase_minor" BETWEEN 0 AND 10000000)
);
--> statement-breakpoint
CREATE INDEX `collection_entry_owner_item` ON `collection_entry` (`user_id`,`item_id`);--> statement-breakpoint
CREATE TABLE `collection_folder` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `collection_folder_user_id_name_key_unique` ON `collection_folder` (`user_id`,`name_key`);--> statement-breakpoint
CREATE TABLE `own_product` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`game_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`category` text,
	`languages` text NOT NULL,
	`edition_note` text,
	`release_date` text,
	`set_id` text,
	`number` text,
	`rarity` text,
	`variants` text NOT NULL,
	`source_ref` text,
	`state` text DEFAULT 'private' NOT NULL,
	`promoted_item_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`set_id`) REFERENCES `catalog_set`(`id`) ON UPDATE cascade ON DELETE no action,
	FOREIGN KEY (`promoted_item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `own_product_owner` ON `own_product` (`user_id`);