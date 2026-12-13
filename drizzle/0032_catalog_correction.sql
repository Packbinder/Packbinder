CREATE TABLE `catalog_correction` (
	`item_id` text NOT NULL,
	`field` text NOT NULL,
	`value` text NOT NULL,
	`source_value` text,
	`source_origin` text,
	`accepted_at` text NOT NULL,
	PRIMARY KEY(`item_id`, `field`),
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `catalog_correction_proposal` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`field` text NOT NULL,
	`value` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`needs_admin_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `catalog_correction_proposal_item` ON `catalog_correction_proposal` (`item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_correction_proposal_user_id_item_id_field_unique` ON `catalog_correction_proposal` (`user_id`,`item_id`,`field`);