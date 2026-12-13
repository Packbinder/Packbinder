import { openDatabase, closeDatabase } from '../../src/core/db/client';
import { revokeConfirmation } from '../../src/core/collection/confirm';
async function main() {
  const db = await openDatabase(process.argv[2]);
  process.send?.('ready');
  process.once('message', async () => {
    await revokeConfirmation({ userId: 'a', role: 'admin', db }, { kind: 'own_product', id: process.argv[3] });
    await closeDatabase(db); process.send?.('done'); process.disconnect?.();
  });
}
void main();
