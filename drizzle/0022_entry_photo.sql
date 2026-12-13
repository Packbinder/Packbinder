-- Eigene Fotos der Posten und die ID-Abbildung für „Fotos wiederherstellen“ (Spec Bilder B4); Nutzerdaten, beginnen leer.
CREATE TABLE `entry_photo` (
	`entry_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`hash` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `collection_entry`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `entry_photo_owner` ON `entry_photo` (`user_id`);--> statement-breakpoint
CREATE TABLE `photo_restore` (
	`user_id` text NOT NULL,
	`old_entry_id` text NOT NULL,
	`new_entry_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `old_entry_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`new_entry_id`) REFERENCES `collection_entry`(`id`) ON UPDATE no action ON DELETE cascade
);
