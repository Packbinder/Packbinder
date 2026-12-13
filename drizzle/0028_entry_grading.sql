PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_collection_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text,
	`own_product_id` text,
	`via_own_product_id` text,
	`quantity` integer NOT NULL,
	`language` text NOT NULL,
	`variant` text,
	`condition` text NOT NULL,
	`purchase_minor` integer,
	`purchase_currency` text DEFAULT 'EUR' NOT NULL,
	`purchase_date` text,
	`folder_id` text,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`owned_since` text DEFAULT '9999-12-31T00:00:00.000Z' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`status_at` text,
	`opened_from_entry_id` text,
	`purchase_manual` integer DEFAULT false NOT NULL,
	`sale_minor` integer,
	`sale_currency` text,
	`sale_fees_minor` integer,
	`sale_platform` text,
	`grade_company` text,
	`grade_label` text,
	`grade_cert` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `catalog_item`(`id`) ON UPDATE cascade ON DELETE no action,
	FOREIGN KEY (`own_product_id`) REFERENCES `own_product`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`via_own_product_id`) REFERENCES `own_product`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`folder_id`) REFERENCES `collection_folder`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`opened_from_entry_id`) REFERENCES `collection_entry`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "collection_entry_status" CHECK("__new_collection_entry"."status" IN ('active', 'opened', 'sold', 'ordered')),
	CONSTRAINT "collection_entry_origin" CHECK("__new_collection_entry"."opened_from_entry_id" IS NULL OR "__new_collection_entry"."opened_from_entry_id" <> "__new_collection_entry"."id"),
	CONSTRAINT "collection_entry_ordered" CHECK("__new_collection_entry"."status" <> 'ordered' OR "__new_collection_entry"."opened_from_entry_id" IS NULL),
	CONSTRAINT "collection_entry_grade" CHECK(("__new_collection_entry"."grade_company" IS NULL) = ("__new_collection_entry"."grade_label" IS NULL) AND ("__new_collection_entry"."grade_cert" IS NULL OR "__new_collection_entry"."grade_company" IS NOT NULL)),
	CONSTRAINT "collection_entry_reference" CHECK(("__new_collection_entry"."item_id" IS NULL) <> ("__new_collection_entry"."own_product_id" IS NULL)),
	CONSTRAINT "collection_entry_quantity" CHECK("__new_collection_entry"."quantity" BETWEEN 1 AND 10000),
	CONSTRAINT "collection_entry_purchase" CHECK("__new_collection_entry"."purchase_minor" IS NULL OR "__new_collection_entry"."purchase_minor" BETWEEN 0 AND 10000000),
	CONSTRAINT "collection_entry_sale" CHECK(("__new_collection_entry"."sale_minor" IS NULL OR "__new_collection_entry"."sale_minor" BETWEEN 0 AND 10000000) AND ("__new_collection_entry"."sale_fees_minor" IS NULL OR "__new_collection_entry"."sale_fees_minor" BETWEEN 0 AND 10000000) AND ("__new_collection_entry"."status" = 'sold' OR ("__new_collection_entry"."sale_minor" IS NULL AND "__new_collection_entry"."sale_currency" IS NULL AND "__new_collection_entry"."sale_fees_minor" IS NULL AND "__new_collection_entry"."sale_platform" IS NULL)))
);
--> statement-breakpoint
INSERT INTO `__new_collection_entry`("id", "user_id", "item_id", "own_product_id", "via_own_product_id", "quantity", "language", "variant", "condition", "purchase_minor", "purchase_currency", "purchase_date", "folder_id", "note", "created_at", "updated_at", "owned_since", "status", "status_at", "opened_from_entry_id", "purchase_manual", "sale_minor", "sale_currency", "sale_fees_minor", "sale_platform") SELECT "id", "user_id", "item_id", "own_product_id", "via_own_product_id", "quantity", "language", "variant", "condition", "purchase_minor", "purchase_currency", "purchase_date", "folder_id", "note", "created_at", "updated_at", "owned_since", "status", "status_at", "opened_from_entry_id", "purchase_manual", "sale_minor", "sale_currency", "sale_fees_minor", "sale_platform" FROM `collection_entry`;--> statement-breakpoint
DROP TABLE `collection_entry`;--> statement-breakpoint
ALTER TABLE `__new_collection_entry` RENAME TO `collection_entry`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `collection_entry_owner_item` ON `collection_entry` (`user_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `collection_entry_opened_from` ON `collection_entry` (`opened_from_entry_id`);--> statement-breakpoint
ALTER TABLE `import_pending` ADD `grade_company` text;--> statement-breakpoint
ALTER TABLE `import_pending` ADD `grade_label` text;--> statement-breakpoint
ALTER TABLE `import_pending` ADD `grade_cert` text;