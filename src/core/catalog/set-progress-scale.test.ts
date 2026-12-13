import { afterEach, expect, test, vi } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { scaled, TIME_FACTOR } from '../../../tests/helpers/time';
import type { UserContext } from '../auth/types';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { user } from '../db/schema/auth';
import { catalogItem, catalogPriceKey, catalogSet, catalogSetImport } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { runInTransaction } from '../db/tx';
import { withReferences } from '../pricing/references';
import { beginImport } from '../pricing/store/import';
import { markGlobalMigrated } from '../pricing/store/markers';
import { setPriceProfileSync } from '../pricing/visibility';
import { itemSearchText } from './records';
import { catalogCards, catalogSets, setProgress } from './repo/browse';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.unstubAllEnvs());

// Größenprobe Set-Fortschritt (Spec Set-Fortschritt A3): ein Spiel mit 150 Sets (eines mit 1.200 Karten, eines mit 300, 148 mit je 100),
// jede Karte in Normal und Reverse mit Preis, Profil Pro aus der Preisdatei samt Referenzen. Das Konto besitzt jede zweite Karte in Normal.
// Set-Seite (300 Karten) und Spielseite (erste Seite der Sets mit ihrem Fortschritt) je unter 300 ms; die Kosten des großen Sets
// enthalten alle 1.200 Karten. Median aus fünf Läufen nach einem Aufwärmlauf; Grenzen mal TEST_TIME_FACTOR.
const LIMIT_MS = scaled(300);
const id = (n: number) => `01K8${String(n).padStart(22, '0')}`;
async function median(fn: () => unknown): Promise<number> {
  await fn(); const runs: number[] = [];
  for (let i = 0; i < 5; i++) { const start = performance.now(); await fn(); runs.push(performance.now() - start); }
  return runs.sort((a, b) => a - b)[2];
}

test('set progress with costs stays fast: a 300-card set and the first page of a game with 150 sets; a 1200-card set is complete', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const db = await catalogDb(tmp(), cleanup);
  const now = new Date('2026-10-23T12:00:00Z'); const at = now.toISOString(); const day = '2026-10-23';
  db.insert(user).values({ id: 'a', email: 'a@example.test', name: 'Synthetic a', role: 'admin', country: 'DE', createdAt: now, updatedAt: now }).run();
  setPriceProfileSync(db, 'pro'); markGlobalMigrated(db, now);
  const sizes = [1200, 300, ...Array.from({ length: 148 }, () => 100)]; let n = 0; const setIds: string[] = [];
  runInTransaction(db, tx => {
    for (const [s, size] of sizes.entries()) {
      const setId = id(1_000_000 + s); setIds.push(setId);
      tx.insert(catalogSet).values({ id: setId, gameId: 'demo-game', code: `S${s}`, slug: `demo-game/S${s}`, nameEn: `Synthetic Set ${s}`, releaseDate: `${2030 - Math.floor(s / 12)}-${String(12 - (s % 12)).padStart(2, '0')}-01`, createdAt: at, updatedAt: at }).run();
      tx.insert(catalogSetImport).values({ setId, status: 'complete' }).run();
      for (let start = 0; start < size; start += 400) {
        const cards = Array.from({ length: Math.min(400, size - start) }, (_, i) => {
          const no = start + i + 1; const nameEn = `Synthetic Card ${s}-${no}`; n++;
          return { id: id(n), gameId: 'demo-game', kind: 'card' as const, setId, number: String(no), numberKey: String(no), slug: `demo-game/S${s}/${no}`, nameEn, nameSearch: itemSearchText(nameEn, null),
            variants: ['plain', 'reverse'], fieldOrigin: {}, createdAt: at, updatedAt: at };
        });
        tx.insert(catalogItem).values(cards).run();
        tx.insert(catalogPriceKey).values(cards.flatMap(c => [{ itemId: c.id, variant: 'plain', source: 'cardmarket', externalId: c.id, field: 'trend' },
          { itemId: c.id, variant: 'reverse', source: 'cardmarket', externalId: c.id, field: 'trend-holo' }])).run();
        tx.insert(collectionEntry).values(cards.filter((_, i) => i % 2 === 0).map(c => ({ id: `e-${c.id}`, userId: 'a', itemId: c.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', createdAt: at, updatedAt: at }))).run();
      }
    }
  });
  const references = new Map([['trend', { base: 'avg30', confirm: 'avg7' }]]);
  const file = openPriceFileWrite(pricesDirFor(db), 'demo-game'); cleanup(() => file.close());
  const ids = Array.from({ length: n }, (_, i) => id(i + 1));
  const job = beginImport(file, { source: 'cardmarket', scope: withReferences(ids.flatMap(externalId => [{ externalId, field: 'trend' }, { externalId, field: 'trend-holo' }]), references), outliers: { references, threshold: 0.5 } });
  for (const externalId of ids) job.add(externalId, { trend: 1, avg30: 1, avg7: 1, 'trend-holo': 2 });
  job.commit({ day, now: new Date(`${day}T06:41:00Z`), dataCreatedAt: null });

  const ctx: UserContext = { userId: 'a', role: 'admin', db };
  const [huge, mid] = setIds;
  const progress = async (sets: string[]) => setProgress(ctx, { gameId: 'demo-game', setIds: sets }, { now });
  // Vollständigkeit: 600 fehlende Karten zu je 1 €, 1.800 fehlende Varianten (600 Normal zu 1 €, 1.200 Reverse zu 2 €), nichts gekappt.
  expect((await progress([huge])).get(huge)).toEqual({ cards: { total: 1200, owned: 600 }, master: { total: 2400, owned: 600 },
    costs: { cards: { EUR: { minor: 60_000, priced: 600, unpriced: 0, sources: [{ source: 'cardmarket', currency: 'EUR', priceDay: day }] } },
      master: { EUR: { minor: 300_000, priced: 1800, unpriced: 0, sources: [{ source: 'cardmarket', currency: 'EUR', priceDay: day }] } } } });
  const page = catalogSets(ctx, { gameId: 'demo-game' });
  expect(page.total).toBe(150); expect(page.rows.map(r => r.id)).toContain(huge);
  const ms = {
    set: await median(async () => { catalogCards(ctx, { gameId: 'demo-game', setId: mid }); await progress([mid]); }),
    game: await median(async () => { const sets = catalogSets(ctx, { gameId: 'demo-game' }); await progress(sets.rows.map(r => r.id)); }),
  };
  process.stdout.write(JSON.stringify({ cards: n, sets: sizes.length, pageCards: page.rows.reduce((sum, r) => sum + r.cards, 0), timeFactor: TIME_FACTOR, setMs: Math.round(ms.set * 10) / 10, gameMs: Math.round(ms.game * 10) / 10 }) + '\n');
  expect(ms.set, 'set').toBeLessThan(LIMIT_MS);
  expect(ms.game, 'game').toBeLessThan(LIMIT_MS);
}, scaled(180_000));
