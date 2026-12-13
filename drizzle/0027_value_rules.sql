CREATE TABLE `account_value_rule` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`percent` integer NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "account_value_rule_kind" CHECK("account_value_rule"."kind" IN ('condition', 'language')),
	CONSTRAINT "account_value_rule_percent" CHECK("account_value_rule"."percent" BETWEEN 0 AND 100)
);
--> statement-breakpoint
ALTER TABLE `user_preference` ADD `value_rules_on` integer DEFAULT false NOT NULL;