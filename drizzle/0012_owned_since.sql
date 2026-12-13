-- Besitzbeginn je Posten (Spec Preise §2). SQLite verlangt beim Hinzufügen einer NOT-NULL-Spalte einen festen Standard; er liegt
-- in der Zukunft, damit eine Zeile ohne gesetzten Wert nie Verlauf vor ihrer Anlage freigibt. Bestehende Posten bekommen den
-- Zeitpunkt der Migration, nicht created_at: das kann aus einer Exportdatei oder einem früheren Variantenwechsel stammen
-- (Entscheid Orchestrator 24.10.2026).
ALTER TABLE `collection_entry` ADD `owned_since` text DEFAULT '9999-12-31T00:00:00.000Z' NOT NULL;--> statement-breakpoint
UPDATE `collection_entry` SET `owned_since` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
