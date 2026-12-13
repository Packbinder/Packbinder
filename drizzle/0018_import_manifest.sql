-- Manifest des Konto-Imports (Plan Öffnen B2): JSON je importierter Zeile Tabelle, ID und Prüfsumme; ältere Importe bleiben ohne (`null`).
ALTER TABLE `account_state` ADD `import_manifest` text;