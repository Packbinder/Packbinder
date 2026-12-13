DROP INDEX `catalog_print_identity`;--> statement-breakpoint
CREATE INDEX `catalog_print_lookup` ON `catalog_item` (`game_id`,`set_id`,`number_key`) WHERE kind = 'card';--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_print_identity` ON `catalog_item` (`game_id`,`set_id`,`number_key`) WHERE kind = 'card' AND status = 'active';