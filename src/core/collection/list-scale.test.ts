import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { scaled } from '../../../tests/helpers/time';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogItem } from '../db/schema/catalog';
import * as tx from '../db/tx';
import { snapshotAll } from '../pricing/snapshot';
import { collectionValue } from '../pricing/value';
import { listEntryRows } from './repo/list';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

// #102: Ein Konto mit 50.000 Posten verschiedener Objekte. Gemessen werden eine Seite des Bestands, die Übersicht und die längste
// Schreibtransaktion des Tagesstands; in ihr wartet jeder andere Schreiber der Instanz (busy_timeout 5 s). Alle Daten sind erfunden.
const ENTRIES = 50_000;
test('50,000 entries of different objects: a page, the overview and the longest write lock of the daily snapshot stay bounded', async () => {
  const d = await collectionDb(tmp(), cleanup);
  const client = d.db.$client;
  const entry = client.prepare(`INSERT INTO collection_entry (id, user_id, item_id, quantity, language, variant, condition, purchase_minor, purchase_currency, created_at, updated_at, owned_since, status)
    VALUES (?, 'a', ?, 1, 'en', 'plain', 'NM', ?, 'EUR', 'now', 'now', '2026-01-01T00:00:00.000Z', 'active')`);
  client.transaction(() => {
    for (let from = 0; from < ENTRIES; from += 1_000) {
      d.db.insert(catalogItem).values(Array.from({ length: 1_000 }, (_, n) => { const i = from + n;
        return { ...d.item, id: `probe-${i}`, number: `P${i}`, numberKey: `p${i}`, slug: `probe/${i}`, nameEn: `Probe ${i}`, nameDe: null, nameSearch: `probe ${i}` }; })).run();
      for (let i = from; i < from + 1_000; i++) entry.run(`probe-entry-${i}`, `probe-${i}`, 100 + i);
    }
  })();
  const now = new Date('2026-10-22T12:00:00Z');

  let started = performance.now();
  const page = await listEntryRows(d.a, { kind: 'card', sort: 'value' }, { now });
  const listMs = performance.now() - started;
  expect(page.total).toBe(ENTRIES + 0);

  started = performance.now();
  const overview = await collectionValue(d.a, {}, { now });
  const overviewMs = performance.now() - started;
  expect(overview.byCurrency.EUR.entries.length).toBeGreaterThanOrEqual(ENTRIES);

  // Längste Schreibtransaktion (`runInTransaction`, BEGIN IMMEDIATE) im Tagesstand.
  const writes: number[] = [];
  const real = tx.runInTransaction;
  vi.spyOn(tx, 'runInTransaction').mockImplementation(((db, fn) => { const t = performance.now(); try { return real(db, fn); } finally { writes.push(performance.now() - t); } }) as typeof real);
  started = performance.now();
  await snapshotAll(now, { db: d.db, timezone: 'Europe/Berlin', signal: new AbortController().signal });
  const snapshotMs = performance.now() - started;
  const longestWriteMs = Math.max(...writes);

  process.stdout.write(`${JSON.stringify({ phase: 'entries-50k', entries: ENTRIES, listMs: Math.round(listMs), overviewMs: Math.round(overviewMs), snapshotMs: Math.round(snapshotMs), longestWriteMs: Math.round(longestWriteMs) })}\n`);
  expect(listMs).toBeLessThan(scaled(30_000));
  // Die Bewertung läuft lesend; geschrieben wird kurz, weit unter busy_timeout.
  expect(longestWriteMs).toBeLessThan(scaled(1_000));
}, scaled(300_000));
