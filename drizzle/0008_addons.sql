CREATE TABLE `addon_state` (
	`addon_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`migrated_version` text
);
--> statement-breakpoint
ALTER TABLE `own_product` ADD `restored_item` text;