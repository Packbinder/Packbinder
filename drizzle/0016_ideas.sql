CREATE TABLE `idea` (
	`id` text PRIMARY KEY NOT NULL,
	`title_de` text,
	`title_en` text,
	`body_de` text,
	`body_en` text,
	`status` text DEFAULT 'open' NOT NULL,
	`merged_into_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`merged_into_id`) REFERENCES `idea`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "idea_status" CHECK("idea"."status" IN ('open', 'planned', 'done')),
	CONSTRAINT "idea_title" CHECK("idea"."title_de" IS NOT NULL OR "idea"."title_en" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX `idea_merged` ON `idea` (`merged_into_id`);--> statement-breakpoint
CREATE TABLE `idea_proposal` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`locale` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`idea_id` text,
	`created_at` text NOT NULL,
	`decided_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`idea_id`) REFERENCES `idea`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "idea_proposal_locale" CHECK("idea_proposal"."locale" IN ('de', 'en')),
	CONSTRAINT "idea_proposal_state" CHECK("idea_proposal"."state" IN ('pending', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE INDEX `idea_proposal_owner` ON `idea_proposal` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idea_proposal_state` ON `idea_proposal` (`state`);--> statement-breakpoint
CREATE TABLE `idea_vote` (
	`user_id` text NOT NULL,
	`idea_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `idea_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`idea_id`) REFERENCES `idea`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idea_vote_idea` ON `idea_vote` (`idea_id`);