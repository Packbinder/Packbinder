import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { modules } from '../../../modules/games';
import { cardmarket } from '../../../modules/sources/cardmarket';
import { cookieHeaders, signUpConfirmed, startTestRuntime, TEST_PASSWORD, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { addEntry } from '../../core/collection/commands';
import { listEntryRows } from '../../core/collection/repo/list';
import { catalogGame, catalogItem, catalogPriceKey, catalogSet } from '../../core/db/schema/catalog';
import { syncPrices } from '../../core/pricing/import';
import { collectionValue } from '../../core/pricing/value';
import { setPriceProfileSync } from '../../core/pricing/visibility';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./opening-actions');
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { request.headers = new Headers(); vi.unstubAllEnvs(); });
const DAY = '2026-10-01';
const valueOpts = { now: new Date(`${DAY}T12:00:00Z`), timezone: 'UTC' };

// Echte Module, ausschließlich synthetische Katalogobjekte und lokaler Test-Runtime.
async function setup(gameId: string) {
  const game = modules.find(g => g.manifest.id === gameId)!.manifest;
  const rt = await startTestRuntime({ dir: tmp(), cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, gameId)).run();
  const { user } = await signUpConfirmed(validBody('opening@example.test'));
  const ctx = { userId: user.id, role: 'admin' as const };
  request.headers = cookieHeaders((await signInServer({ email: user.email, password: TEST_PASSWORD })).headers);
  const scope = await formScope(user.id);
  const base = { gameId, fieldOrigin: {}, createdAt: '2026-09-01', updatedAt: '2026-09-01' };
  rt.db.insert(catalogSet).values({ ...base, id: 'set', code: 'SYN', slug: 'synthetic', nameEn: 'Synthetic Set' }).run();
  const variants = game.variants.map(v => v.id);
  rt.db.insert(catalogItem).values([
    { ...base, id: 'box', kind: 'sealed', category: 'display', slug: 'synthetic-box', nameEn: 'Synthetic Box', nameSearch: 'synthetic box', languages: game.languages },
    { ...base, id: 'content', kind: game.kind === 'full' ? 'card' : 'sealed', category: game.kind === 'full' ? null : 'booster',
      setId: 'set', number: game.kind === 'full' ? '1' : null, numberKey: game.kind === 'full' ? '1' : null,
      slug: 'synthetic-content', nameEn: 'Synthetic Content', nameSearch: 'synthetic content', variants: game.kind === 'full' ? variants : null,
      languages: game.languages },
  ]).run();
  const added = await addEntry(ctx, { itemId: 'box', quantity: 1, language: game.languages[0], condition: 'sealed', purchaseMinor: 1001 });
  if (!('entry' in added)) throw Error('duplicate');
  return { rt, game, ctx, scope, box: added.entry };
}

test.each(modules.map(g => g.manifest.id))('%s: search, open catalog sealed with valid content and conserve every cent', async gameId => {
  const t = await setup(gameId);
  const search = await actions.openingSearchAction(t.scope, gameId, 'Synthetic', 'de');
  if (!search.ok) throw Error(search.code);
  expect(search.data.map(h => h.kind).sort()).toEqual(t.game.kind === 'full' ? ['card', 'sealed'] : ['sealed', 'sealed']);
  const hit = search.data.find(h => h.id === 'content')!;
  expect(hit.languages).toEqual(t.game.languages);
  expect(hit.variants.map(v => v.id)).toEqual(t.game.kind === 'full' ? t.game.variants.map(v => v.id) : []);
  const line = { itemId: hit.id, quantity: 3, language: hit.languages[0], variant: hit.variants[0]?.id ?? null,
    condition: hit.kind === 'card' ? 'NM' : 'sealed' };
  const opened = await actions.openEntryAction(t.scope, t.box.id, { quantity: 1, date: DAY }, [line]);
  if (!opened.ok) throw Error(opened.code);
  const view = await actions.openingViewAction(t.scope, opened.data.id);
  if (!view.ok) throw Error(view.code);
  expect(view.data).toMatchObject({ opening: { status: 'opened' }, contentCostMinor: 1001, unassignedMinor: 0 });
  expect(view.data.content.map(r => [r.quantity, r.purchaseMinor]).sort()).toEqual([[1, 333], [2, 334]]);
  expect(view.data.content.every(r => r.itemId === hit.id && r.variant === line.variant && r.language === line.language && r.status === 'active')).toBe(true);
  const value = await collectionValue(t.ctx, {}, valueOpts);
  expect(value.total.cost.minor).toBe(1001);
  expect(value.entries.map(r => r.id).sort()).toEqual(view.data.content.map(r => r.id).sort());
});

test('magic: DE/EN nonfoil, foil and etched use variant market prices for distribution and active value', async () => {
  const t = await setup('magic');
  setPriceProfileSync(t.rt.db, 'pro');
  // Dieselbe Karte: nonfoil trend=100, foil trend-foil=300. Etched ist ein eigener Druck mit trend-foil=500.
  const item = t.rt.db.select().from(catalogItem).where(eq(catalogItem.id, 'content')).get()!;
  t.rt.db.insert(catalogItem).values({ ...item, id: 'etched', number: '2', numberKey: '2', slug: 'synthetic-etched', nameEn: 'Synthetic Etched', nameSearch: 'synthetic etched', variants: ['etched'] }).run();
  t.rt.db.insert(catalogPriceKey).values([
    { itemId: 'box', variant: '', source: 'cardmarket', externalId: 'box-price', field: 'trend' },
    { itemId: 'content', variant: 'nonfoil', source: 'cardmarket', externalId: 'card-price', field: 'trend' },
    { itemId: 'content', variant: 'foil', source: 'cardmarket', externalId: 'card-price', field: 'trend-foil' },
    { itemId: 'etched', variant: 'etched', source: 'cardmarket', externalId: 'etched-price', field: 'trend-foil' },
  ]).run();
  const source = { ...cardmarket, async *priceGuide(): AsyncGenerator<{ externalId: string; fields: Record<string, number | null> }> {
    yield { externalId: 'box-price', fields: { trend: 100, avg7: 100, avg30: 100 } };
    yield { externalId: 'card-price', fields: { trend: 1, avg7: 1, avg30: 1, 'trend-foil': 3, 'avg7-foil': 3, 'avg30-foil': 3 } };
    yield { externalId: 'etched-price', fields: { 'trend-foil': 5, 'avg7-foil': 5, 'avg30-foil': 5 } };
  }, priceGuideCreatedAt: () => `${DAY}T02:00:00Z` };
  await syncPrices({ db: t.rt.db, gameId: 'magic', now: new Date(`${DAY}T06:00:00Z`), timezone: 'UTC', sources: [source], signal: new AbortController().signal });
  expect((await collectionValue(t.ctx, {}, valueOpts)).total.market.cardmarket.minor).toBe(10000);
  const search = await actions.openingSearchAction(t.scope, 'magic', 'Synthetic Content', 'de');
  expect(search).toMatchObject({ ok: true, data: [{ languages: expect.arrayContaining(['de', 'en']), variants: [
    { id: 'nonfoil', label: 'nonfoil' }, { id: 'foil', label: 'foil' }, { id: 'etched', label: 'etched' },
  ] }] });
  const lines = ['de', 'en'].flatMap(language => ['nonfoil', 'foil', 'etched'].map(variant => ({
    itemId: variant === 'etched' ? 'etched' : 'content', quantity: 1, language, variant, condition: 'NM',
  })));
  const preview = await actions.previewOpeningAction(t.scope, t.box.id, lines, { quantity: 1, date: DAY });
  expect(preview).toMatchObject({ ok: true, data: { contentCostMinor: 1001, unassignedMinor: 0 } });
  expect((await collectionValue(t.ctx, {}, valueOpts)).entries.map(r => r.id)).toEqual([t.box.id]);
  const opened = await actions.openEntryAction(t.scope, t.box.id, { quantity: 1, date: DAY }, lines);
  if (!opened.ok) throw Error(opened.code);
  const view = await actions.openingViewAction(t.scope, opened.data.id);
  if (!view.ok) throw Error(view.code);
  expect(view.data.content.map(r => [r.variant, r.language, r.purchaseMinor])).toEqual([
    ['nonfoil', 'de', 56], ['foil', 'de', 167], ['etched', 'de', 278],
    ['nonfoil', 'en', 55], ['foil', 'en', 167], ['etched', 'en', 278],
  ]);
  expect(view.data.contentCostMinor).toBe(1001);
  const value = await collectionValue(t.ctx, {}, valueOpts);
  expect(value.total).toMatchObject({ market: { cardmarket: { minor: 1800, pieces: 6 } }, cost: { minor: 1001, pieces: 6 } });
  expect(value.entries).toHaveLength(6);
  expect(value.entries.every(r => r.id !== t.box.id && r.basis === 'market')).toBe(true);
  const cards = await listEntryRows(t.ctx, { kind: 'card', gameId: 'magic' }, valueOpts);
  expect(cards.rows.reduce((sum, r) => sum + r.costMinor!, 0)).toBe(1001);
  expect(cards.rows.reduce((sum, r) => sum + r.valueMinor!, 0)).toBe(1800);
  expect((await listEntryRows(t.ctx, { kind: 'sealed', gameId: 'magic' }, valueOpts)).rows).toEqual([]);
});
