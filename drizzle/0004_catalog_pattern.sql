CREATE TABLE `catalog_package_conflict` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`package_id` text NOT NULL,
	`reason` text NOT NULL,
	`detail` text NOT NULL,
	`version` text NOT NULL,
	`first_seen` text NOT NULL,
	`last_seen` text NOT NULL,
	`resolved_at` text
);
--> statement-breakpoint
CREATE TABLE `catalog_package_key` (
	`keyspace` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`package_id` text NOT NULL,
	`status` text NOT NULL,
	`game_id` text NOT NULL,
	`version` text NOT NULL,
	PRIMARY KEY(`keyspace`, `source`, `external_id`)
);
--> statement-breakpoint
CREATE TABLE `catalog_package_revocation` (
	`keyspace` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`wrong_id` text NOT NULL,
	`game_id` text NOT NULL,
	`version` text NOT NULL,
	PRIMARY KEY(`keyspace`, `source`, `external_id`, `wrong_id`)
);
--> statement-breakpoint
CREATE TABLE `catalog_package_state` (
	`game_id` text PRIMARY KEY NOT NULL,
	`format` text NOT NULL,
	`version` text NOT NULL,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE TABLE `catalog_set_alias` (
	`old_id` text PRIMARY KEY NOT NULL,
	`new_id` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`new_id`) REFERENCES `catalog_set`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_catalog_alias` (
	`old_id` text PRIMARY KEY NOT NULL,
	`new_id` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`new_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_catalog_alias`("old_id", "new_id", "reason", "created_at") SELECT "old_id", "new_id", "reason", "created_at" FROM `catalog_alias`;--> statement-breakpoint
DROP TABLE `catalog_alias`;--> statement-breakpoint
ALTER TABLE `__new_catalog_alias` RENAME TO `catalog_alias`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_catalog_candidate` (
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
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_catalog_candidate`("id", "game_id", "kind", "record", "record_hash", "reason", "status", "created_at", "decided_at", "item_id") SELECT "id", "game_id", "kind", "record", "record_hash", "reason", "status", "created_at", "decided_at", "item_id" FROM `catalog_candidate`;--> statement-breakpoint
DROP TABLE `catalog_candidate`;--> statement-breakpoint
ALTER TABLE `__new_catalog_candidate` RENAME TO `catalog_candidate`;--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_candidate_game_id_record_hash_unique` ON `catalog_candidate` (`game_id`,`record_hash`);--> statement-breakpoint
CREATE TABLE `__new_catalog_item` (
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
	FOREIGN KEY (`set_id`) REFERENCES `catalog_set`(`id`) ON UPDATE cascade ON DELETE no action,
	CONSTRAINT "catalog_card_identity_required" CHECK("__new_catalog_item"."kind" <> 'card' OR ("__new_catalog_item"."set_id" IS NOT NULL AND "__new_catalog_item"."number_key" IS NOT NULL AND length(trim("__new_catalog_item"."number_key")) > 0))
);
--> statement-breakpoint
INSERT INTO `__new_catalog_item`("id", "game_id", "kind", "set_id", "number", "number_key", "slug", "name_en", "name_de", "name_search", "rarity", "variants", "category", "languages", "edition_note", "release_date", "status", "field_origin", "created_at", "updated_at") SELECT "id", "game_id", "kind", "set_id", "number", "number_key", "slug", "name_en", "name_de", "name_search", "rarity", "variants", "category", "languages", "edition_note", "release_date", "status", "field_origin", "created_at", "updated_at" FROM `catalog_item`;--> statement-breakpoint
DROP TABLE `catalog_item`;--> statement-breakpoint
ALTER TABLE `__new_catalog_item` RENAME TO `catalog_item`;--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_print_identity` ON `catalog_item` (`game_id`,`set_id`,`number_key`) WHERE kind = 'card';--> statement-breakpoint
CREATE INDEX `catalog_name_search` ON `catalog_item` (`game_id`,`name_search`);--> statement-breakpoint
CREATE TABLE `__new_catalog_price_key` (
	`item_id` text NOT NULL,
	`variant` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`field` text NOT NULL,
	PRIMARY KEY(`item_id`, `variant`, `source`, `field`),
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_catalog_price_key`("item_id", "variant", "source", "external_id", "field") SELECT "item_id", "variant", "source", "external_id", "field" FROM `catalog_price_key`;--> statement-breakpoint
DROP TABLE `catalog_price_key`;--> statement-breakpoint
ALTER TABLE `__new_catalog_price_key` RENAME TO `catalog_price_key`;--> statement-breakpoint
CREATE TABLE `__new_catalog_set_import` (
	`set_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`item_count` integer DEFAULT 0 NOT NULL,
	`detail_hash` text,
	`details_at` text,
	FOREIGN KEY (`set_id`) REFERENCES `catalog_set`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_catalog_set_import`("set_id", "status", "item_count", "detail_hash", "details_at") SELECT "set_id", "status", "item_count", "detail_hash", "details_at" FROM `catalog_set_import`;--> statement-breakpoint
DROP TABLE `catalog_set_import`;--> statement-breakpoint
ALTER TABLE `__new_catalog_set_import` RENAME TO `catalog_set_import`;--> statement-breakpoint
CREATE TABLE `__new_catalog_set_key` (
	`set_id` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	PRIMARY KEY(`set_id`, `source`, `external_id`),
	FOREIGN KEY (`set_id`) REFERENCES `catalog_set`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_catalog_set_key`("set_id", "source", "external_id") SELECT "set_id", "source", "external_id" FROM `catalog_set_key`;--> statement-breakpoint
DROP TABLE `catalog_set_key`;--> statement-breakpoint
ALTER TABLE `__new_catalog_set_key` RENAME TO `catalog_set_key`;--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_set_key_source_external_id_unique` ON `catalog_set_key` (`source`,`external_id`);--> statement-breakpoint
CREATE TABLE `__new_catalog_source_key` (
	`item_id` text NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	PRIMARY KEY(`item_id`, `source`, `external_id`),
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_catalog_source_key`("item_id", "source", "external_id") SELECT "item_id", "source", "external_id" FROM `catalog_source_key`;--> statement-breakpoint
DROP TABLE `catalog_source_key`;--> statement-breakpoint
ALTER TABLE `__new_catalog_source_key` RENAME TO `catalog_source_key`;--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_source_key_source_external_id_unique` ON `catalog_source_key` (`source`,`external_id`);--> statement-breakpoint
ALTER TABLE `catalog_set` ADD `field_origin` text DEFAULT '{}' NOT NULL;