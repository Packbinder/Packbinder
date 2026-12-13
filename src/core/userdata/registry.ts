// Jede Tabelle der Datenbank ist hier klassifiziert: Nutzerdaten (Konto löschen jetzt, Export ab M4) oder Instanzdaten.
// Eine neue Tabelle ohne Eintrag macht das Gate tests/gates/user-scope.test.ts rot.

export type UserTableMatch = { column: string } | { verificationValue: true };
export type UserTable = { table: string; match: UserTableMatch; deleteOrder: number; exchange: { section: string } | { excluded: string } };
export type InstanceTable = { table: string; reason: string };

const userTableList: UserTable[] = [];
const instanceTableList: InstanceTable[] = [];

export function registerUserTable(entry: UserTable): void {
  const prior = userTableList.find(t => t.table === entry.table);
  if (prior) { if (JSON.stringify(prior) !== JSON.stringify(entry)) throw new Error(`Tabelle widersprüchlich registriert: ${entry.table}`); return; }
  userTableList.push(entry);
}

export function registerInstanceTable(table: string, reason: string): void {
  instanceTableList.push({ table, reason });
}

// In Löschreihenfolge; `user` steht zuletzt.
export function userTables(): readonly UserTable[] {
  return [...userTableList].sort((a, b) => a.deleteOrder - b.deleteOrder);
}

export function instanceTables(): readonly InstanceTable[] {
  return [...instanceTableList];
}

// Vergleicht die Tabellen der Datenbank (ohne SQLite-Systemtabellen) mit dem Register.
export function checkClassification(tables: readonly string[]): string[] {
  const registered = [...userTableList.map(entry => entry.table), ...instanceTableList.map(entry => entry.table)];
  const problems: string[] = [];
  for (const entry of userTableList) if (!entry.exchange || !('section' in entry.exchange ? entry.exchange.section : entry.exchange.excluded)) problems.push(`${entry.table}: exchange fehlt`);
  for (const table of tables) if (!registered.includes(table)) problems.push(`${table}: nicht klassifiziert`);
  for (const table of new Set(registered)) {
    if (registered.filter(name => name === table).length > 1) problems.push(`${table}: mehrfach klassifiziert`);
    if (!tables.includes(table)) problems.push(`${table}: registriert, aber nicht in der Datenbank`);
  }
  return problems;
}

// Spaltennamen sind die der Datenbank (SQL), nicht die Drizzle-Schlüssel.
registerUserTable({ table: 'session', match: { column: 'user_id' }, deleteOrder: 10, exchange: { excluded: 'Sitzungen sind instanzgebunden' } });
registerUserTable({ table: 'account', match: { column: 'user_id' }, deleteOrder: 20, exchange: { excluded: 'Anmeldedaten werden nicht übertragen' } });
// Reset-Vorgänge tragen die Nutzer-ID im Feld value, Passkey-Anfragen im gültigen JSON unter userData.id.
registerUserTable({ table: 'verification', match: { verificationValue: true }, deleteOrder: 30, exchange: { excluded: 'Verifikationen sind instanzgebunden' } });
registerUserTable({ table: 'user', match: { column: 'id' }, deleteOrder: 1000, exchange: { section: 'account' } });
for (const [table, deleteOrder] of [['collection_entry', 100], ['catalog_confirmation', 110], ['own_product', 120], ['collection_folder', 130], ['collection_snapshot', 140], ['account_rate', 150], ['account_state', 160]] as const) {
  const sections: Record<string, string> = { collection_entry: 'entries', own_product: 'ownProducts', collection_folder: 'folders', collection_snapshot: 'snapshots' };
  registerUserTable({ table, match: { column: 'user_id' }, deleteOrder,
    exchange: sections[table] ? { section: sections[table] } : { excluded: table === 'catalog_confirmation' ? 'Bestätigungen gelten nur in ihrer Instanz' : table === 'account_state' ? 'Dauerhafter Marker der Zielinstanz' : 'Stundenzähler der Instanz' } });
}
// Liste „Zu klären“ (Nachtrag Abgleich §2): Zeilen eines Konto-Imports, Abschnitt `pending` im Export.
registerUserTable({ table: 'import_pending', match: { column: 'user_id' }, deleteOrder: 105, exchange: { section: 'pending' } });
// Bestellungen in „Zu klären“ (Spec Bestellungen §2): verarbeitete Kennungen gegen doppeltes Einspielen, Abschnitt `orderImportKeys`.
registerUserTable({ table: 'order_import_key', match: { column: 'user_id' }, deleteOrder: 106, exchange: { section: 'orderImportKeys' } });
// Eigene Fotos (Spec Bilder B4): die Datei nennt am Posten nur `photo: true`, die Bilder kommen als ZIP; die Abbildung alt → neu gilt
// nur in der Zielinstanz. Konto löschen entfernt zusätzlich `DATA_DIR/images/user/<userId>/`.
registerUserTable({ table: 'entry_photo', match: { column: 'user_id' }, deleteOrder: 95, exchange: { excluded: 'Fotos im ZIP-Download, am Posten nur als Kennzeichen' } });
// Antrag auf Fotofreigabe (Spec Bilder B1d): bis zur Bestätigung Nutzerdaten; danach steht das Foto ohne Urheber im Katalog.
registerUserTable({ table: 'photo_release', match: { column: 'user_id' }, deleteOrder: 97, exchange: { excluded: 'Antrag gilt nur in dieser Instanz' } });
// Vorschlag einer Katalogkorrektur (Spec Katalog korrigieren §6): bis zur Bestätigung Nutzerdaten; die Korrektur steht danach ohne Urheber im Katalog.
registerUserTable({ table: 'catalog_correction_proposal', match: { column: 'user_id' }, deleteOrder: 98, exchange: { excluded: 'Vorschlag gilt nur in dieser Instanz' } });
registerUserTable({ table: 'photo_restore', match: { column: 'user_id' }, deleteOrder: 96, exchange: { excluded: 'ID-Abbildung der Zielinstanz' } });
// Wunschliste (Spec Wunschliste §1): Abschnitt `wishlist` im Export; ein Ersetzen des Konto-Imports lässt sie stehen.
registerUserTable({ table: 'wishlist_item', match: { column: 'user_id' }, deleteOrder: 102, exchange: { section: 'wishlist' } });
// Aussehen (Plan M5d): eigene Themes und die Wahl von Theme und Modus, Abschnitt `themes` im Export.
registerUserTable({ table: 'user_theme', match: { column: 'user_id' }, deleteOrder: 135, exchange: { section: 'themes' } });
// `user_preference` trägt auch Abschlag-Schalter, Preis-Hinweise und Monatsbericht; deren Abschnitte (`valueRules`, `priceAlerts`, `monthlyReport`) schreiben dieselbe Zeile.
registerUserTable({ table: 'user_preference', match: { column: 'user_id' }, deleteOrder: 136, exchange: { section: 'themes' } });
// Abmeldelink des Monatsberichts (Spec Monatsbericht §2.1): nur der Hash, gilt nur in dieser Instanz.
registerUserTable({ table: 'monthly_report_token', match: { column: 'user_id' }, deleteOrder: 134, exchange: { excluded: 'Abmeldelink gilt nur in dieser Instanz' } });
// Währungen des Kontos (Spec Preise §7.7): nach Land vorbelegt, nicht übertragen.
registerUserTable({ table: 'account_currency', match: { column: 'user_id' }, deleteOrder: 137, exchange: { excluded: 'Kontoeinstellung, nach Land vorbelegt' } });
// Abschlag je Zustand und Sprache (Spec Abschlag §3): Abschnitt `valueRules` im Export; als Einstellung blockiert er weder Wiederherstellen noch Konto-Import.
registerUserTable({ table: 'account_value_rule', match: { column: 'user_id' }, deleteOrder: 138, exchange: { section: 'valueRules' } });
// Ideen (Spec Umzug §4): eigene Stimmen und Vorschläge sind Nutzerdaten, Abschnitt `ideas` im Export. Freigegebene Ideen sind
// Instanzdaten ohne Urheber und bleiben nach dem Löschen eines Kontos stehen.
registerUserTable({ table: 'idea_vote', match: { column: 'user_id' }, deleteOrder: 138, exchange: { section: 'ideas' } });
registerUserTable({ table: 'idea_proposal', match: { column: 'user_id' }, deleteOrder: 139, exchange: { section: 'ideas' } });
registerInstanceTable('idea', 'Freigegebene Ideen ohne Urheber; wer vorschlug oder stimmte, steht nur in den Nutzertabellen');
registerInstanceTable('catalog_link', 'Gelernte Produktpfade ohne Nutzerbezug');

registerInstanceTable('instance_meta', 'Einstellungen der Instanz (z. B. Registrierung offen)');
registerInstanceTable('job_run', 'Läufe geplanter Aufgaben, ohne Nutzerbezug');
registerInstanceTable('__drizzle_migrations', 'Stand der Migrationen');

for (const table of ['catalog_game', 'catalog_set', 'catalog_set_key', 'catalog_set_import', 'catalog_item', 'catalog_source_key', 'catalog_price_key', 'catalog_alias', 'catalog_candidate', 'catalog_set_alias', 'catalog_package_key', 'catalog_package_revocation', 'catalog_package_state', 'catalog_package_conflict']) {
  registerInstanceTable(table, 'Gemeinsamer Katalog ohne Nutzerbezug');
}

for (const table of ['price_fetch', 'price_point']) registerInstanceTable(table, 'Marktpreise ausschließlich für benötigte externe IDs');

registerInstanceTable('catalog_correction', 'Bestätigte Katalogkorrekturen ohne Urheber (Spec Katalog korrigieren §6)');
registerInstanceTable('catalog_shared_photo', 'Freigegebene Fotos als Katalogbild, ohne Urheber (Spec Bilder B1d)');
for (const table of ['source_product', 'source_product_group']) registerInstanceTable(table, 'Produktcache einer Bildquelle ohne Nutzerbezug (Spec Bilder B1d)');
registerInstanceTable('addon_state', 'Schalter und Migrationsstand der mitgelieferten Addons');

registerUserTable({ table: 'passkey', match: { column: 'user_id' }, deleteOrder: 15, exchange: { excluded: 'Anmeldedaten werden nicht übertragen' } });
