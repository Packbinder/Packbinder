CREATE TABLE `catalog_alias` (
	`old_id` text PRIMARY KEY NOT NULL,
	`new_id` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`new_id`) REFERENCES `catalog_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `catalog_candidate` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`kind` text NOT NULL,
	`record` text NOT NULL,
	`record_hash` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` text NOT NULL,
	`decided_at` text,
	`item_id` text,
	FOREIGN KEY (`game_id`) REFERENCES `catalog_game`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_candidate_game_id_record_hash_unique` ON `catalog_candidate` (`game_id`,`record_hash`);--> statement-breakpoint
CREATE TABLE `catalog_game` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`last_sync_at` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `catalog_item` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`kind` text NOT NULL,
	`set_id` text,
	`number` text,
	`number_key` text,
	`slug` text NOT NULL,
	`name_en` text NOT NULL,
	`name_de` text,
	`name_search` text NOT NULL,
	`rarity` text,
	`variants` text,
	`category` text,
	`languages` text,
	`edition_note` text,
	`release_date` text,
	`status` text DEFAULT 'active' NOT NULL,
	`field_origin` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `catalog_game`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`set_id`) REFERENCES `catalog_set`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "catalog_card_identity_required" CHECK("catalog_item"."kind" <> 'card' OR ("catalog_item"."set_id" IS NOT NULL AND "catalog_item"."number_key" IS NOT NULL AND length(trim("catalog_item"."number_key")) > 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_print_identity` ON `catalog_item` (`game_id`,`set_id`,`number_key`) WHERE kind = 'card';--> statement-breakpoint
CREATE INDEX `catalog_name_search` ON `catalog_item` (`game_id`,`name_search`);--> statement-breakpoint
CREATE TABLE `catalog_price_key` (
	`item_id` text NOT NULL,
	`variant` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`field` text NOT NULL,
	PRIMARY KEY(`item_id`, `variant`),
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `catalog_set` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`code` text NOT NULL,
	`slug` text NOT NULL,
	`name_en` text NOT NULL,
	`name_de` text,
	`release_date` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`game_id`) REFERENCES `catalog_game`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_set_game_id_code_unique` ON `catalog_set` (`game_id`,`code`);--> statement-breakpoint
CREATE TABLE `catalog_set_import` (
	`set_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`item_count` integer DEFAULT 0 NOT NULL,
	`detail_hash` text,
	`details_at` text,
	FOREIGN KEY (`set_id`) REFERENCES `catalog_set`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `catalog_set_key` (
	`set_id` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	PRIMARY KEY(`set_id`, `source`),
	FOREIGN KEY (`set_id`) REFERENCES `catalog_set`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_set_key_source_external_id_unique` ON `catalog_set_key` (`source`,`external_id`);--> statement-breakpoint
CREATE TABLE `catalog_source_key` (
	`item_id` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	PRIMARY KEY(`item_id`, `source`),
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_source_key_source_external_id_unique` ON `catalog_source_key` (`source`,`external_id`);