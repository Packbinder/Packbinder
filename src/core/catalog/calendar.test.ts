import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogGame, catalogItem, catalogSet, catalogSetAlias } from '../db/schema/catalog';
import { catalogCalendar } from './repo/browse';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const TODAY = '2026-11-02';

// Spec Kalender §2: liest nur `release_date`; Grenzen mit festem Tag, nie mit dem heutigen.
async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  const set = (code: string, releaseDate: string | null) => d.db.insert(catalogSet).values({ id: `set-${code}`, gameId: 'demo-game', code, slug: code, nameEn: `Set ${code}`, nameDe: code === 'today' ? 'Set heute' : null, releaseDate, createdAt: 'now', updatedAt: 'now' }).run();
  set('today', TODAY); set('later', '2027-01-15'); set('soon', '2026-11-20'); set('recent', '2026-10-30'); set('edge', '2026-09-03'); set('old', '2026-09-02'); set('nodate', null);
  return d;
}
const codes = (rows: { code: string }[]) => rows.map(r => r.code);

test('upcoming starts today and ascends; recent covers the last 60 days and descends; sets without a date are missing', async () => {
  const d = await setup();
  const calendar = catalogCalendar(d.a, { today: TODAY });
  expect(codes(calendar.upcoming)).toEqual(['today', 'soon', 'later']);
  // 02.11. minus 60 Tage ist der 03.09.; der 02.09. fällt heraus.
  expect(codes(calendar.recent)).toEqual(['recent', 'edge']);
  expect(calendar.upcoming[0]).toMatchObject({ id: 'set-today', gameId: 'demo-game', nameEn: 'Set today', nameDe: 'Set heute', releaseDate: TODAY, cards: 0 });
});

test('counts active cards, switched-off games and merged sets are missing, the game filter narrows', async () => {
  const d = await setup();
  d.db.update(catalogItem).set({ setId: 'set-soon' }).where(eq(catalogItem.id, d.item.id)).run();
  expect(catalogCalendar(d.a, { today: TODAY }).upcoming.find(r => r.code === 'soon')?.cards).toBe(1);
  d.db.update(catalogItem).set({ status: 'retired' }).where(eq(catalogItem.id, d.item.id)).run();
  expect(catalogCalendar(d.a, { today: TODAY }).upcoming.find(r => r.code === 'soon')?.cards).toBe(0);
  d.db.insert(catalogSetAlias).values({ oldId: 'set-soon', newId: 'set-later', reason: 'synthetic', createdAt: 'now' }).run();
  expect(codes(catalogCalendar(d.a, { today: TODAY }).upcoming)).toEqual(['today', 'later']);
  expect(catalogCalendar(d.a, { today: TODAY, gameId: 'demo-game' }).upcoming).toHaveLength(2);
  expect(catalogCalendar(d.a, { today: TODAY, gameId: 'other' })).toEqual({ upcoming: [], recent: [] });
  d.db.update(catalogGame).set({ enabled: false }).where(eq(catalogGame.id, 'demo-game')).run();
  expect(catalogCalendar(d.a, { today: TODAY })).toEqual({ upcoming: [], recent: [] });
  expect(catalogCalendar(d.a, { today: TODAY, gameId: 'demo-game' })).toEqual({ upcoming: [], recent: [] });
});
