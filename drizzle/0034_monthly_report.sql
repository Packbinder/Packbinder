CREATE TABLE `monthly_report_token` (
	`user_id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monthly_report_token_hash` ON `monthly_report_token` (`token_hash`);--> statement-breakpoint
ALTER TABLE `user_preference` ADD `monthly_report_on` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `user_preference` ADD `monthly_report_last` text;