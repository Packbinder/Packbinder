import { expect, test } from 'vitest';
import { uploadPendingCsv } from './pending-csv-upload';

// Spec CSV §1: Die Datei geht roh als text/csv mit Kontokennung; zu groß wird gar nicht erst gesendet.
const file = new File(['Name;Menge\nA;1\n'], 'a.csv', { type: 'text/csv' });
const data = { status: 'preview', counts: { rows: 1, new: 1, likelyDuplicate: 0, alreadyImported: 0, matched: 0, skippedStatus: 0, errors: 0 }, errors: [], ignoredColumns: [], saleColumns: [] };

test('sends the raw file with the account scope and the choices in the address', async () => {
  const calls: [string, RequestInit][] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => { calls.push([url, init]); return Response.json({ ok: true, data }); }) as unknown as typeof fetch;
  expect(await uploadPendingCsv(file, 'scope', { mode: 'import', game: 'demo game', asNew: true }, fetchImpl)).toEqual({ ok: true, data });
  expect(calls[0][0]).toBe('/api/pending/import?mode=import&game=demo+game&new=1');
  expect(calls[0][1]).toMatchObject({ method: 'POST', credentials: 'same-origin', body: file });
  expect(new Headers(calls[0][1].headers).get('content-type')).toBe('text/csv');
  expect(new Headers(calls[0][1].headers).get('x-packbinder-scope')).toBe('scope');
  await uploadPendingCsv(file, 'scope', { mode: 'preview' }, fetchImpl);
  expect(calls[1][0]).toBe('/api/pending/import?mode=preview');
});

test('a file over the limit is not sent; failures keep their code; anything else is unknown', async () => {
  let sent = 0;
  const fetchImpl = (body: unknown) => (async () => { sent++; return Response.json(body); }) as unknown as typeof fetch;
  expect(await uploadPendingCsv(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.csv'), 'scope', { mode: 'preview' }, fetchImpl({}))).toEqual({ ok: false, code: 'TOO_LARGE' });
  expect(sent).toBe(0);
  expect(await uploadPendingCsv(file, 'scope', { mode: 'import' }, fetchImpl({ ok: false, code: 'PENDING_FULL' }))).toEqual({ ok: false, code: 'PENDING_FULL' });
  expect(await uploadPendingCsv(file, 'scope', { mode: 'import' }, fetchImpl({ nonsense: true }))).toEqual({ ok: false, code: 'unknown' });
  expect(await uploadPendingCsv(file, 'scope', { mode: 'import' }, (async () => { throw new Error('net'); }) as unknown as typeof fetch)).toEqual({ ok: false, code: 'unknown' });
});
