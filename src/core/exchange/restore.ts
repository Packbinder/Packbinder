import type { UserContext } from '../auth/types';
import { collectionTransaction } from '../collection/commands';
import { fail } from '../collection/rules';
import { ENTRY_ROWS_MAX } from '../collection/repo/store';
import { loadConfig } from '../config';
import { parseExport } from './format';
import { restoreData } from './repo/restore';
export async function restoreCollection(ctx: UserContext, input: string | Uint8Array): Promise<{ warnings: string[]; wishlistDropped?: number }> {
  const limit = loadConfig({ RESTORE_MAX_BYTES: process.env.RESTORE_MAX_BYTES }).restoreMaxBytes;
  const size = typeof input === 'string' ? Buffer.byteLength(input, 'utf8') : input.byteLength;
  if (size > limit) fail('TOO_LARGE');
  let raw: unknown;
  try { raw = JSON.parse(typeof input === 'string' ? input : Buffer.from(input).toString('utf8')); }
  catch { return fail('INVALID_EXPORT'); }
  const doc = parseExport(raw);
  // #102: höchstens so viele Posten-Zeilen wie die Obergrenze je Konto (`ENTRY_ROWS_MAX`); geprüft vor der Transaktion, das Konto bleibt leer.
  if (doc.entries.length > ENTRY_ROWS_MAX) fail('ENTRIES_FULL');
  return collectionTransaction(ctx, scoped => restoreData(scoped, doc));
}
