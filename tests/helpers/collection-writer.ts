import { openDatabase, closeDatabase } from '../../src/core/db/client';
import { addEntry } from '../../src/core/collection/commands';
async function main() {
const db = await openDatabase(process.argv[2]);
process.send?.('ready');
process.once('message', async () => {
  const results: string[] = [];
  for (const purchaseMinor of [2, 3]) {
    try { await addEntry({ userId: 'a', role: 'admin', db }, { itemId: process.argv[3], quantity: 1, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor }); results.push('ok'); }
    catch (error) { results.push((error as { body: { code: string } }).body.code); }
  }
  await closeDatabase(db); process.send?.(results); process.disconnect?.();
});

}
void main();
