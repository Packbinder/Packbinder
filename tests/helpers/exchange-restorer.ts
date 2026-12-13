import { openDatabase, closeDatabase } from '../../src/core/db/client';
import { restoreCollection } from '../../src/core/exchange/restore';
async function main() {
const db = await openDatabase(process.argv[2]);
process.send?.('ready');
process.once('message', async (json: string) => {
  try { await restoreCollection({ userId: 'b', role: 'user', db }, json); process.send?.({ status: 'ok' }); }
  catch (cause) { process.send?.({ status: 'error', code: (cause as { body?: { code?: string } }).body?.code }); }
  finally { await closeDatabase(db); process.disconnect?.(); }
});

}
void main();
