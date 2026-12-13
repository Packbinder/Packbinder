CREATE TABLE `collection_snapshot` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`game_id` text NOT NULL,
	`kind` text NOT NULL,
	`purchase_fallback_minor` integer NOT NULL,
	`cost_minor` integer NOT NULL,
	`pieces` integer NOT NULL,
	`pieces_without_value` integer NOT NULL,
	`sources` text NOT NULL,
	`price_day` text,
	`recorded_at` text NOT NULL,
	`origin` text NOT NULL,
	`timezone` text NOT NULL,
	`hint` text NOT NULL,
	PRIMARY KEY(`user_id`, `day`, `game_id`, `kind`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `price_fetch` (
	`source` text NOT NULL,
	`game_id` text NOT NULL,
	`day` text NOT NULL,
	`attempted_at` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`data_created_at` text,
	`last_attempted_at` text,
	`last_error` text,
	PRIMARY KEY(`source`, `game_id`, `day`)
);
--> statement-breakpoint
CREATE TABLE `price_point` (
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`field` text NOT NULL,
	`currency` text NOT NULL,
	`day` text NOT NULL,
	`value_minor` integer NOT NULL,
	PRIMARY KEY(`source`, `external_id`, `field`, `day`)
);
