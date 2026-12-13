CREATE TABLE `user_preference` (
	`user_id` text PRIMARY KEY NOT NULL,
	`theme_id` text,
	`mode` text DEFAULT 'system' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "user_preference_mode" CHECK("user_preference"."mode" IN ('light', 'dark', 'system'))
);
--> statement-breakpoint
CREATE TABLE `user_theme` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `user_theme_owner` ON `user_theme` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_theme_custom` ON `user_theme` (`user_id`) WHERE "user_theme"."kind" = 'custom';