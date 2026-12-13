import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogItem } from '../db/schema/catalog';
import { createOwnProduct } from './products';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const box = (name: string) => ({ gameId: 'demo-game', kind: 'sealed' as const, name, category: 'booster', languages: ['en'] });

// #101: Ähnliche Objekte sucht die Datenbank; gleich heißt wie bisher: englischer oder deutscher Name gleich nach `normalizeSearch`.
test('similar lists catalog items whose English or German name equals the new name, at most 20', async () => {
  const { a, db, item } = await collectionDb(tmp(), cleanup);
  const row = (id: string, nameEn: string, nameDe: string | null, nameSearch: string) => ({ ...item, id, slug: id, nameEn, nameDe, nameSearch, number: id, numberKey: id });
  db.insert(catalogItem).values([
    row('en', 'Élite Box', null, 'elite box'),
    row('de', 'Trainer Box', 'Elite Box', 'trainer box elite box'),
    row('en-de', 'Elite Box', 'Top-Box', 'elite box top-box'),
    row('longer', 'Elite Box Plus', null, 'elite box plus'),
    row('inside', 'Mega Elite Box', 'Elite Box Mega', 'mega elite box elite box mega'),
    ...Array.from({ length: 25 }, (_, i) => row(`many-${i}`, 'Elite_Box%', null, 'elite_box%')),
  ]).run();
  const { similar } = await createOwnProduct(a, box('ELITE BOX'));
  expect(similar.map(s => s.id).sort()).toEqual(['de', 'en', 'en-de']);
  expect(similar.find(s => s.id === 'de')).toEqual({ id: 'de', gameId: 'demo-game', kind: 'card', name: 'Trainer Box' });
  // Platzhalter im Namen ändern das Ergebnis nicht (die genaue Gleichheit prüft JS); höchstens 20 Treffer.
  expect((await createOwnProduct(a, box('Elite_Box%'))).similar).toHaveLength(20);
  expect((await createOwnProduct(a, box('Elite Bo_'))).similar).toEqual([]);
});

test('after the hourly limit no statement reads catalog_item', async () => {
  vi.stubEnv('PRODUCT_LIMIT_PER_HOUR', '1');
  const { a, db } = await collectionDb(tmp(), cleanup);
  await createOwnProduct(a, box('Erste Box'));
  const prepare = vi.spyOn(db.$client, 'prepare');
  await expect(createOwnProduct(a, box('Zweite Box'))).rejects.toMatchObject({ body: { code: 'RATE_LIMITED' } });
  expect(prepare.mock.calls.map(([sql]) => String(sql)).filter(sql => /catalog_item/.test(sql))).toEqual([]);
});

// Gegenlesen PR #108: Platzhalter im Namen sind keine Muster, und die Datenbank liefert je Seite der Suche höchstens die Grenze an Zeilen.
test('a name of % or _ reads at most the limit of rows; the result stays the same', async () => {
  const { a, db, item } = await collectionDb(tmp(), cleanup);
  db.$client.transaction(() => { for (let from = 0; from < 2_000; from += 500) db.insert(catalogItem).values(Array.from({ length: 500 }, (_, n) => { const i = from + n;
    return { ...item, id: `many-${i}`, slug: `many-${i}`, number: `M${i}`, numberKey: `m${i}`, nameEn: `Probe ${i} Box`, nameDe: `Probe ${i} Kiste`, nameSearch: `probe ${i} box probe ${i} kiste` }; })).run(); })();
  const real = db.$client.prepare.bind(db.$client); const read: number[] = [];
  vi.spyOn(db.$client, 'prepare').mockImplementation(((source: string) => {
    const stmt = real(source);
    if (!/from "catalog_item"/.test(source)) return stmt;
    const all = stmt.all.bind(stmt);
    return Object.assign(stmt, { all: (...args: unknown[]) => { const rows = all(...args); read.push(rows.length); return rows; } });
  }) as typeof db.$client.prepare);
  for (const name of ['%', '_', '% %', 'Probe 1 Box']) {
    read.length = 0;
    const { similar } = await createOwnProduct(a, box(name));
    expect(read.length).toBeGreaterThan(0);
    expect(Math.max(...read), name).toBeLessThanOrEqual(20);
    expect(similar.map(s => s.id), name).toEqual(name === 'Probe 1 Box' ? ['many-1'] : []);
  }
});
