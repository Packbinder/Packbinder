-- Ersteinrichtung (Spec Preise §6): Eine bestehende Instanz (mit mindestens einem Konto) gilt als eingerichtet und zeigt in der
-- Verwaltung einmalig „Neu: Preisumfang wählen“, bis ein Admin das Profil bestätigt. Eine frische Instanz ohne Konto bleibt
-- uneingerichtet; der Assistent setzt den Marker. Ein Bootstrap gibt es für bestehende Instanzen nicht.
INSERT OR IGNORE INTO `instance_meta` (`key`, `value`) SELECT 'setup_completed_at', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE EXISTS (SELECT 1 FROM `user`);--> statement-breakpoint
INSERT OR IGNORE INTO `instance_meta` (`key`, `value`) SELECT 'setup_profile_notice', '1' WHERE EXISTS (SELECT 1 FROM `user`);
