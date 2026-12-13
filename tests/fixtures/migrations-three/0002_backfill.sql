UPDATE items SET price = 0;
--> statement-breakpoint
CREATE INDEX items_price ON items(price);
