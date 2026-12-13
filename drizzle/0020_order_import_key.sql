-- Bestellungen in „Zu klären“ (Spec Bestellungen §2): verarbeitete Kennungen eines Bestell-Imports je Konto; Nutzerdaten, beginnt leer.
CREATE TABLE `order_import_key` (
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
