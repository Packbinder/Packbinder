import { afterEach, expect, test, vi } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { scaled } from '../../../tests/helpers/time';
import type { UserContext } from '../auth/types';
import { itemSearchText } from '../catalog/records';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { user } from '../db/schema/auth';
import { catalogItem, catalogPriceKey, catalogSet } from '../db/schema/catalog';
import { collectionEntry, wishlistItem } from '../db/schema/collection';
import { runInTransaction } from '../db/tx';
import { priceAlerts, savePriceAlertSettings } from './alerts';
import { beginImport } from './store/import';
import { markGlobalMigrated } from './store/markers';
import { setPriceProfileSync } from './visibility';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.unstubAllEnvs());

// Größenprobe Preis-Hinweise (Spec Preis-Hinweise §3): 5.000 Posten mit Preisen an beiden Tagen und 5.000 Wünsche mit Zielpreis, ein Seitenaufruf unter 1 s (mal TEST_TIME_FACTOR).
// Median aus fünf Läufen nach einem Aufwärmlauf.
const COUNT = 5000; const LIMIT_MS = scaled(1000);
const id = (n: number) => `01K8${String(n).padStart(22, '0')}`;

test('price alerts for 5000 entries and 5000 target prices take less than a second', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const db = await catalogDb(tmp(), cleanup);
  const now = new Date('2026-11-02T12:00:00Z'); const at = now.toISOString();
  db.insert(user).values({ id: 'a', email: 'a@example.test', name: 'Synthetic a', role: 'admin', country: 'DE', createdAt: now, updatedAt: now }).run();
  setPriceProfileSync(db, 'pro'); markGlobalMigrated(db, new Date('2026-09-01T00:00:00Z'));
  const ids = Array.from({ length: COUNT }, (_, n) => id(n + 1));
  runInTransaction(db, tx => {
    tx.insert(catalogSet).values({ id: 'set', gameId: 'demo-game', code: 'S', slug: 'demo-game/S', nameEn: 'Synthetic Set', createdAt: at, updatedAt: at }).run();
    for (let start = 0; start < COUNT; start += 400) {
      const cards = ids.slice(start, start + 400).map((itemId, i) => { const nameEn = `Synthetic ${start + i}`; return { id: itemId, gameId: 'demo-game', kind: 'card' as const, setId: 'set', number: String(start + i), numberKey: String(start + i), slug: `demo-game/${start + i}`, nameEn, nameSearch: itemSearchText(nameEn, null), variants: ['plain'], fieldOrigin: {}, createdAt: at, updatedAt: at }; });
      tx.insert(catalogItem).values(cards).run();
      tx.insert(catalogPriceKey).values(cards.map(c => ({ itemId: c.id, variant: 'plain', source: 'cardmarket', externalId: c.id, field: 'trend' }))).run();
      tx.insert(collectionEntry).values(cards.map(c => ({ id: `e-${c.id}`, userId: 'a', itemId: c.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', ownedSince: '2026-09-01T00:00:00.000Z', createdAt: at, updatedAt: at }))).run();
      // Dazu die volle Wunschliste mit Zielpreis: Die Übersicht rechnet beides bei jedem Aufruf.
      tx.insert(wishlistItem).values(cards.map(c => ({ id: `w-${c.id}`, userId: 'a', itemId: c.id, variant: 'plain', createdAt: at, targetMinor: 1_000_000, targetCurrency: 'EUR' }))).run();
    }
  });
  const file = openPriceFileWrite(pricesDirFor(db), 'demo-game'); cleanup(() => file.close());
  for (const [day, factor] of [['2026-10-26', 1], ['2026-11-02', 2]] as const) {
    const job = beginImport(file, { source: 'cardmarket', scope: ids.map(externalId => ({ externalId, field: 'trend', history: true })) });
    ids.forEach((externalId, n) => job.add(externalId, { trend: (n + 1) * factor / 100 }));
    job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });
  }
  const ctx: UserContext = { userId: 'a', role: 'admin', db };
  await savePriceAlertSettings(ctx, { on: true, percent: 20, minMinor: 1 });
  const run = () => priceAlerts(ctx, { today: '2026-11-02', timezone: 'UTC' });
  const result = await run();
  expect(result.count).toBe(COUNT * 2);
  expect(result.targets).toHaveLength(COUNT);
  expect(result.byCurrency.EUR.up.slice(0, 3).map(a => a.changeMinor)).toEqual([5000, 4999, 4998]);
  const runs: number[] = [];
  for (let i = 0; i < 5; i++) { const start = performance.now(); await run(); runs.push(performance.now() - start); }
  const median = runs.sort((a, b) => a - b)[2];
  console.log(`Preis-Hinweise, 5.000 Posten und 5.000 Zielpreise: Median ${median.toFixed(0)} ms, Maximum ${runs[4].toFixed(0)} ms`);
  expect(median).toBeLessThan(LIMIT_MS);
}, 120_000);
