import { afterEach, expect, test, vi } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { UserContext } from '../auth/types';
import { user } from '../db/schema/auth';
import { catalogItem, catalogPriceKey, catalogSet, catalogSetImport } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { runInTransaction } from '../db/tx';
import { itemSearchText } from './records';
import { catalogCardRarities, catalogCards, catalogCardSets, catalogGameCards, catalogGames, catalogProducts, catalogProductSets, catalogSets } from './repo/browse';
import { scaled, TIME_FACTOR } from '../../../tests/helpers/time';
import { writeTestPrices } from '../../../tests/helpers/price-file';
import { setPriceProfileSync } from '../pricing/visibility';
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.unstubAllEnvs());

// Größentest Katalog-Ansicht (Plan 2026-10-23, Task 9): 100.000 aktive Objekte in einem Spiel, ein Set mit 1.200 Karten,
// ein Konto besitzt jede zweite Karte dieses Sets. Bestwert aus fünf reihum verteilten Läufen nach einem Aufwärmlauf (`bestOf`); Grenzen mal TEST_TIME_FACTOR.
const PAGE_LIMIT_MS = scaled(150);
const LIST_LIMIT_MS = scaled(300);
// Wert-Sortierung (Spec TCG-27, Plan Task 1): alle passenden Objekte bekommen ihren Sortierwert aus der Preisdatei.
const VALUE_LIMIT_MS = scaled(600);
// Alle Karten eines Spiels nach Wert (Entscheid Orchestrator 29.11.2026, Grenze TCG-33): 98.200 Karten bei Sammler, also jede Karte mit
// fremdem aktuellen Preis; das größte echte Spiel hat rund 42.000 Karten. Lokal rund 870 ms, der CI-Runner ist bei diesem Test 4–6× langsamer
// (3.400–5.050 ms bei Faktor 3), daher 2.500 ms mal Faktor.
const GAME_VALUE_LIMIT_MS = scaled(2500);
const id = (n: number) => `01K8${String(n).padStart(22, '0')}`;
// Bestwert je Abfrage (TCG-40): Die fünf Läufe gehen reihum über alle Abfragen und liegen damit über den ganzen Messabschnitt verteilt. Fremde
// Störungen auf dem Runner können eine Messung nur verlängern; eine langsame Phase traf beim Median aufeinanderfolgender Läufe alle Läufe einer
// Abfrage (gameByName 496 statt rund 300 ms). Ein fehlender Index oder ein Vollscan macht dagegen jeden Lauf langsam und reißt die Grenze weiter.
function bestOf<K extends string>(queries: Record<K, () => unknown>): Record<K, number> {
  const entries = Object.entries(queries) as [K, () => unknown][];
  for (const [, fn] of entries) fn();
  const best = Object.fromEntries(entries.map(([k]) => [k, Infinity])) as Record<K, number>;
  for (let round = 0; round < 5; round++) {
    for (const [k, fn] of entries) { const start = performance.now(); fn(); best[k] = Math.min(best[k], performance.now() - start); }
  }
  return best;
}

test('catalog pages stay fast on 100000 objects: page 1, a late page and „missing“ of a 1200-card set, the same for all cards of the game', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const db = await catalogDb(tmp(), cleanup);
  const now = new Date('2026-10-23T12:00:00Z'); const at = now.toISOString();
  db.insert(user).values({ id: 'a', email: 'a@example.test', name: 'Synthetic a', role: 'admin', country: 'DE', createdAt: now, updatedAt: now }).run();
  const sizes = [1200, ...Array.from({ length: 97 }, () => 1000)]; let n = 0;
  runInTransaction(db, tx => {
    for (const [s, size] of sizes.entries()) {
      const setId = id(1_000_000 + s);
      tx.insert(catalogSet).values({ id: setId, gameId: 'demo-game', code: `S${s}`, slug: `demo-game/S${s}`, nameEn: `Synthetic Set ${s}`, releaseDate: `20${String(10 + (s % 15)).padStart(2, '0')}-01-01`, createdAt: at, updatedAt: at }).run();
      tx.insert(catalogSetImport).values({ setId, status: 'complete' }).run();
      for (let start = 0; start < size; start += 500) {
        tx.insert(catalogItem).values(Array.from({ length: Math.min(500, size - start) }, (_, i) => {
          const no = start + i + 1; const nameEn = `Synthetic Card ${s}-${no}`; n++;
          return { id: id(n), gameId: 'demo-game', kind: 'card' as const, setId, number: String(no), numberKey: String(no), slug: `demo-game/S${s}/${no}`, nameEn, nameSearch: itemSearchText(nameEn, null),
            rarity: no % 10 === 0 ? null : no % 2 ? 'Common' : 'Uncommon', variants: ['plain'], fieldOrigin: {}, createdAt: at, updatedAt: at };
        })).run();
      }
    }
    for (let start = 0; start < 1800; start += 500) {
      tx.insert(catalogItem).values(Array.from({ length: Math.min(500, 1800 - start) }, (_, i) => {
        const p = start + i; const nameEn = `Synthetic Product ${p}`; n++;
        // Katalog-Filter: je 600 Produkte einer Art, die Hälfte ohne Set, der Rest gleichmäßig in drei Sets (je 300).
        return { id: id(n), gameId: 'demo-game', kind: 'sealed' as const, slug: `demo-game/products/${p}`, nameEn, nameSearch: itemSearchText(nameEn, null), category: ['booster', 'tin', 'box_collection'][p % 3],
          setId: p % 2 ? null : id(1_000_000 + (p / 2) % 3), fieldOrigin: {}, createdAt: at, updatedAt: at };
      })).run();
    }
    // Je Objekt ein Preis-Schlüssel (Karten normal, Produkte ohne Variante); Preise für neun von zehn Objekten.
    for (let start = 1; start <= n; start += 500) {
      tx.insert(catalogPriceKey).values(Array.from({ length: Math.min(500, n + 1 - start) }, (_, i) => ({ itemId: id(start + i), variant: start + i > 98_200 ? '' : 'plain', source: 'cardmarket', externalId: id(start + i), field: 'trend' }))).run();
    }
    tx.insert(collectionEntry).values(Array.from({ length: 600 }, (_, i) => ({ id: `e-${i}`, userId: 'a', itemId: id(2 * i + 1), quantity: 1, language: 'en', variant: 'plain', condition: 'NM', createdAt: at, updatedAt: at }))).run();
  });
  expect(n).toBe(100_000);
  const ctx: UserContext = { userId: 'a', role: 'admin', db };
  // Sammler: jede Karte zeigt ihren aktuellen Preis, die Wert-Sortierung liest also alle passenden Objekte (der teuerste Fall).
  setPriceProfileSync(db, 'collector');
  writeTestPrices(db, 'demo-game', Array.from({ length: n }, (_, i) => i + 1).filter(k => k % 10).map(k => ({ source: 'cardmarket', externalId: id(k), field: 'trend', minor: 1 + (k * 7919) % 100_000 })));
  const big = id(1_000_000);
  expect(catalogCards(ctx, { gameId: 'demo-game', setId: big }).total).toBe(1200);
  expect(catalogCards(ctx, { gameId: 'demo-game', setId: big, filter: 'missing' }).total).toBe(600);
  expect(catalogCards(ctx, { gameId: 'demo-game', setId: big, page: 24 }).rows.at(-1)?.number).toBe('1200');
  // Karten als eigener Weg (Spec Karten §1): alle 98.200 Karten des Spiels, Seite 1, späte Seite, fehlend, nach Name, ein Set, Suche.
  expect(catalogGameCards(ctx, { gameId: 'demo-game' }).total).toBe(98_200);
  expect(catalogGameCards(ctx, { gameId: 'demo-game', filter: 'owned' }).total).toBe(600);
  expect(catalogGameCards(ctx, { gameId: 'demo-game', setId: big, page: 24 }).rows.at(-1)?.number).toBe('1200');
  // Katalog-Filter (Spec Katalog-Filter §4): Seltenheit über das ganze Spiel, Produkte nach Art, Set und ohne Set.
  expect(catalogGameCards(ctx, { gameId: 'demo-game', rarity: 'Common' }).total).toBe(49_100);
  expect(catalogProducts(ctx, { gameId: 'demo-game', category: 'tin' }).total).toBe(600);
  expect(catalogProducts(ctx, { gameId: 'demo-game', setId: big }).total).toBe(300);
  expect(catalogProducts(ctx, { gameId: 'demo-game', setId: null }).total).toBe(900);
  const byValue = catalogGameCards(ctx, { gameId: 'demo-game', sort: 'value' });
  expect(byValue.total).toBe(98_200); expect(byValue.rows[0].number).not.toBeNull();
  expect(catalogGameCards(ctx, { gameId: 'demo-game', sort: 'set', dir: 'desc', page: 1964 }).rows.at(-1)?.number).toBe('1');
  expect(catalogGameCards(ctx, { gameId: 'demo-game', minValue: 50_000 }).total).toBeGreaterThan(40_000);
  const ms = bestOf({
    first: () => catalogCards(ctx, { gameId: 'demo-game', setId: big }),
    late: () => catalogCards(ctx, { gameId: 'demo-game', setId: big, page: 24 }),
    missing: () => catalogCards(ctx, { gameId: 'demo-game', setId: big, filter: 'missing' }),
    byName: () => catalogCards(ctx, { gameId: 'demo-game', setId: big, sort: 'name', page: 24 }),
    sets: () => catalogSets(ctx, { gameId: 'demo-game' }),
    games: () => catalogGames(ctx),
    gameFirst: () => catalogGameCards(ctx, { gameId: 'demo-game' }),
    gameLate: () => catalogGameCards(ctx, { gameId: 'demo-game', page: 1900 }),
    gameMissing: () => catalogGameCards(ctx, { gameId: 'demo-game', filter: 'missing' }),
    gameByName: () => catalogGameCards(ctx, { gameId: 'demo-game', sort: 'name', page: 1900 }),
    gameInSet: () => catalogGameCards(ctx, { gameId: 'demo-game', setId: big, page: 24 }),
    gameSearch: () => catalogGameCards(ctx, { gameId: 'demo-game', q: 'card 5-1' }),
    cardSets: () => catalogCardSets(ctx, 'demo-game'),
    cardRarities: () => catalogCardRarities(ctx, 'demo-game'),
    gameRarity: () => catalogGameCards(ctx, { gameId: 'demo-game', rarity: 'Common', page: 880 }),
    productSets: () => catalogProductSets(ctx, 'demo-game'),
    productCategory: () => catalogProducts(ctx, { gameId: 'demo-game', category: 'tin', page: 12 }),
    productInSet: () => catalogProducts(ctx, { gameId: 'demo-game', setId: big, page: 6 }),
    productNoSet: () => catalogProducts(ctx, { gameId: 'demo-game', setId: null, page: 18 }),
    gameByValue: () => catalogGameCards(ctx, { gameId: 'demo-game', sort: 'value', page: 1900 }),
    setByValue: () => catalogCards(ctx, { gameId: 'demo-game', setId: big, sort: 'value', page: 24 }),
    productByValue: () => catalogProducts(ctx, { gameId: 'demo-game', sort: 'value', page: 30 }),
    gameSetDesc: () => catalogGameCards(ctx, { gameId: 'demo-game', sort: 'set', dir: 'desc', page: 1900 }),
    // Mindestwert (Spec TCG-27 §2b) über das ganze Spiel in Standardsortierung, späte Seite: dieselben Sortierwerte wie bei Wert.
    gameMinValue: () => catalogGameCards(ctx, { gameId: 'demo-game', minValue: 50_000, page: 800 }),
  });
  process.stdout.write(JSON.stringify({ objects: n, bigSet: 1200, owned: 600, timeFactor: TIME_FACTOR, ...Object.fromEntries(Object.entries(ms).map(([k, v]) => [`${k}Ms`, Math.round(v * 10) / 10])) }) + '\n');
  for (const key of ['first', 'late', 'missing', 'byName', 'gameFirst', 'gameLate', 'gameMissing', 'gameByName', 'gameInSet', 'gameSearch', 'cardRarities', 'gameRarity', 'productSets', 'productCategory', 'productInSet', 'productNoSet', 'gameSetDesc'] as const) expect(ms[key], key).toBeLessThan(PAGE_LIMIT_MS);
  for (const key of ['setByValue', 'productByValue'] as const) expect(ms[key], key).toBeLessThan(VALUE_LIMIT_MS);
  for (const key of ['gameByValue', 'gameMinValue'] as const) expect(ms[key], key).toBeLessThan(GAME_VALUE_LIMIT_MS);
  expect(ms.cardSets).toBeLessThan(LIST_LIMIT_MS);
  expect(ms.sets).toBeLessThan(LIST_LIMIT_MS); expect(ms.games).toBeLessThan(LIST_LIMIT_MS);
}, scaled(180_000));
