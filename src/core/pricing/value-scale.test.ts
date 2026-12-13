import { afterEach, expect, test, vi } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { scaled, TIME_FACTOR } from '../../../tests/helpers/time';
import type { UserContext } from '../auth/types';
import { itemSearchText } from '../catalog/records';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { user } from '../db/schema/auth';
import { catalogItem, catalogPriceKey, catalogSet } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { optimizeDatabase } from '../db/optimize';
import { runInTransaction } from '../db/tx';
import { sourceModules } from '../modules/sources';
import { beginImport } from './store/import';
import { markGlobalMigrated } from './store/markers';
import { collectionValue } from './value';
import { setPriceProfileSync } from './visibility';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.unstubAllEnvs());

// Größenprobe Übersicht (Ausfall 24.11.2026, #136): `collectionValue` prüft je Objekt die mehrdeutigen Schlüssel jeder Quelle mit
// `exclusivePriceKeys`. Ein Konto mit 5.000 aktiven Posten in einem Katalog mit 100.000 Karten und 500.000 Schlüsseln dieser Quelle, ohne
// Statistik (`sqlite_stat1`) wie vor dem ersten Analysieren: Die Übersicht bleibt unter 5 s (mal TEST_TIME_FACTOR). Der erste Lauf zählt
// schon, damit ein falscher Plan (alle Schlüssel der Quelle je Posten, damals über sechs Minuten) nicht fünfmal wartet; danach Median aus fünf.
// Zuletzt `optimizeDatabase` auf derselben Datenbank: unter 1 s, danach Statistik für `catalog_price_key` und die Übersicht weiter unter 5 s.
const OWNED = 5000; const ITEMS = 100_000; const KEYS_PER_ITEM = 5; const LIMIT_MS = scaled(5000);
const id = (n: number) => `01K8${String(n).padStart(22, '0')}`;

test('overview value for 5000 entries with 500000 keys of an exclusive source and no statistics takes less than 5 s', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const exclusive = sourceModules().find(s => s.exclusivePriceKeys)!.id;
  const db = await catalogDb(tmp(), cleanup);
  const now = new Date('2026-11-24T12:00:00Z'); const at = now.toISOString(); const day = '2026-11-24';
  db.insert(user).values({ id: 'a', email: 'a@example.test', name: 'Synthetic a', role: 'admin', country: 'DE', createdAt: now, updatedAt: now }).run();
  setPriceProfileSync(db, 'pro'); markGlobalMigrated(db, new Date('2026-09-01T00:00:00Z'));
  const owned = Array.from({ length: OWNED }, (_, n) => id(n + 1));
  runInTransaction(db, tx => {
    tx.insert(catalogSet).values({ id: 'set', gameId: 'demo-game', code: 'S', slug: 'demo-game/S', nameEn: 'Synthetic Set', createdAt: at, updatedAt: at }).run();
    for (let start = 0; start < ITEMS; start += 400) {
      const cards = Array.from({ length: 400 }, (_, i) => { const no = start + i; const nameEn = `Synthetic ${no}`;
        return { id: id(no + 1), gameId: 'demo-game', kind: 'card' as const, setId: 'set', number: String(no), numberKey: String(no), slug: `demo-game/${no}`, nameEn, nameSearch: itemSearchText(nameEn, null), variants: ['plain'], fieldOrigin: {}, createdAt: at, updatedAt: at }; });
      tx.insert(catalogItem).values(cards).run();
      // Jede Karte trägt fünf eigene Schlüssel der Quelle (eindeutig, also nicht mehrdeutig) wie ein großer Cardmarket-Katalog.
      tx.insert(catalogPriceKey).values(cards.flatMap(c => Array.from({ length: KEYS_PER_ITEM }, (_, v) => ({ itemId: c.id, variant: `v${v}`, source: exclusive, externalId: `${c.id}-${v}`, field: 'market' })))).run();
      const mine = cards.filter(c => c.id <= owned[OWNED - 1]);
      if (!mine.length) continue;
      tx.insert(catalogPriceKey).values(mine.map(c => ({ itemId: c.id, variant: 'plain', source: 'cardmarket', externalId: c.id, field: 'trend' }))).run();
      tx.insert(collectionEntry).values(mine.map(c => ({ id: `e-${c.id}`, userId: 'a', itemId: c.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', ownedSince: '2026-09-01T00:00:00.000Z', createdAt: at, updatedAt: at }))).run();
    }
  });
  const file = openPriceFileWrite(pricesDirFor(db), 'demo-game'); cleanup(() => file.close());
  const job = beginImport(file, { source: 'cardmarket', scope: owned.map(externalId => ({ externalId, field: 'trend' })) });
  owned.forEach((externalId, n) => job.add(externalId, { trend: (n + 1) / 100 }));
  job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  expect(db.$client.prepare(`SELECT count(*) AS n FROM catalog_price_key WHERE source = ?`).get(exclusive)).toEqual({ n: ITEMS * KEYS_PER_ITEM });
  expect(db.$client.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'sqlite_stat1'`).get()).toBeUndefined();

  const ctx: UserContext = { userId: 'a', role: 'admin', db };
  const run = () => collectionValue(ctx, {}, { now, timezone: 'UTC' });
  let start = performance.now(); const result = await run(); const first = performance.now() - start;
  expect(result.entries).toHaveLength(OWNED);
  expect(result.total.market.cardmarket).toEqual({ minor: OWNED * (OWNED + 1) / 2, pieces: OWNED });
  expect(first, 'first run').toBeLessThan(LIMIT_MS);
  const runs: number[] = [];
  for (let i = 0; i < 5; i++) { start = performance.now(); await run(); runs.push(performance.now() - start); }
  const median = runs.sort((a, b) => a - b)[2];
  expect(median).toBeLessThan(LIMIT_MS);
  // Statistik auf derselben Datenbank (wie nach dem Start oder einem Katalog-Lauf): begrenzt analysiert, also kurz; danach bleibt die Übersicht schnell.
  start = performance.now(); optimizeDatabase(db); const optimizeMs = performance.now() - start;
  expect(db.$client.prepare(`SELECT count(*) AS n FROM sqlite_stat1 WHERE tbl = 'catalog_price_key'`).get()).toEqual({ n: 2 });
  start = performance.now(); await run(); const analyzedMs = performance.now() - start;
  process.stdout.write(JSON.stringify({ entries: OWNED, exclusiveKeys: ITEMS * KEYS_PER_ITEM, timeFactor: TIME_FACTOR, firstMs: Math.round(first), medianMs: Math.round(median), maxMs: Math.round(runs[4]),
    optimizeMs: Math.round(optimizeMs), analyzedMs: Math.round(analyzedMs) }) + '\n');
  expect(optimizeMs, 'optimize').toBeLessThan(scaled(1000));
  expect(analyzedMs, 'with statistics').toBeLessThan(LIMIT_MS);
}, scaled(180_000));
