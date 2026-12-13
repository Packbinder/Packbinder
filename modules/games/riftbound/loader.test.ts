import { expect, test } from 'vitest';
import { createRiftbound, galleryUrl, GALLERY_PAGE, matchSingles, riftbound as mappedRiftbound } from './loader';
import responses from './fixtures/responses.json';
import cards from './fixtures/cards.json';
import recording from './fixtures/cards-recording.json';
import { manifest } from './manifest';
import { checkContract } from '../../../tests/contract/check-contract';
import { collect, moduleContext } from '../../../tests/helpers/module-context';
import { createSealedModule } from '../_sealed/create-sealed-module';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { applyBatch, createApplyRun } from '../../../src/core/catalog/apply';
import { catalogCandidate, catalogGame, catalogItem, catalogPriceKey, catalogSourceKey } from '../../../src/core/db/schema/catalog';
import type { CatalogRecord } from '../../../src/core/catalog/records';
// Baseline rules without maintenance overrides; the checked-in mapping has its own integration case below.
const riftbound = createRiftbound({});
type Page = { data: Record<string, unknown>[]; metadata: { totalItems: number } };
const singlesUrl = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_22.json';
const fixture = () => structuredClone({ ...responses, ...cards }) as Record<string, unknown>;
/** Both pages on the first page with the true total: a complete snapshot. */
function complete(extra: Record<string, unknown>[] = []) {
  const d = fixture(); const a = d[galleryUrl(0)] as Page; const b = d[galleryUrl(GALLERY_PAGE)] as Page;
  a.data.push(...b.data, ...extra); a.metadata.totalItems = a.data.length; delete d[galleryUrl(GALLERY_PAGE)]; return d;
}
const cardRows = (rows: CatalogRecord[]) => rows.filter((r): r is Extract<CatalogRecord, { type: 'card' }> => r.type === 'card');
const byId = (rows: CatalogRecord[], id: string) => cardRows(rows).find(r => r.sourceKeys[0].externalId === id)!;
const cm = (r: Extract<CatalogRecord, { type: 'card' }>) => r.sourceKeys.find(k => k.source === 'cardmarket')?.externalId;
const products = (d = fixture()) => (d[singlesUrl] as { products: { idProduct: number; name: string; idExpansion: number }[] }).products;
const productOf = (name: string) => String(products().find(p => p.name === name)!.idProduct);

test('Riftbound contract: gallery prints with set, number and rarity, no images; sealed unchanged', async () => {
  const d = complete(); expect(await checkContract(riftbound, moduleContext(d).ctx)).toEqual([]);
  const rows = await collect(riftbound, moduleContext(d).ctx);
  const sets = rows.filter(r => r.type === 'set');
  expect(sets.map(s => s.type === 'set' && [s.keys[0], s.code])).toEqual(expect.arrayContaining([[{ source: 'riotgallery', externalId: 'OGN' }, 'OGN'], [{ source: 'riotgallery', externalId: 'SFD' }, 'SFD']]));
  const all = cardRows(rows);
  expect(all.every(c => c.variants.join() === 'normal' && !c.imageRef && c.setKey.source === 'riotgallery')).toBe(true);
  expect(all.map(c => c.number)).toEqual(expect.arrayContaining(['OGN-066', 'OGN-066a', 'OGN-302*']));
  expect(all.every(c => !c.number.includes('/'))).toBe(true);
  expect(new Set(all.map(c => c.rarity))).toEqual(new Set(['Rare', 'Showcase', 'Common', 'Uncommon', 'Epic'].filter(r => all.some(c => c.rarity === r))));
  expect(rows.filter(r => r.type === 'set-complete')).toHaveLength(sets.length);
  // Sealed is exactly what the former sealed-only module produced from the same list.
  const before = await collect(createSealedModule(manifest), moduleContext(responses).ctx);
  expect(rows.filter(r => r.type === 'sealed')).toEqual(before);
});

test('names: subtitle, legend tag, fallback name; only a single print and a single product get a key', async () => {
  const c = moduleContext(complete()); const rows = await collect(riftbound, c.ctx);
  const [unique, unique2] = recording.cases.unique;
  expect(cm(byId(rows, unique))).toBe(productOf('Synthetic Card 0, Synthetic Title 0'));
  expect(byId(rows, unique).nameEn).toBe('Synthetic Card 0, Synthetic Title 0');
  expect(cm(byId(rows, unique2))).toBe(productOf('Synthetic Card 1'));
  expect(cm(byId(rows, recording.cases.fallback[0]))).toBe(productOf('Synthetic Card 3'));
  expect(byId(rows, unique).priceKeys).toEqual([{ variant: 'normal', source: 'cardmarket', field: 'trend', externalId: cm(byId(rows, unique)) }, { variant: 'normal', source: 'cardmarket', field: 'trend-foil', externalId: cm(byId(rows, unique)) }]);
  // Legends are named "tag, name"; their several prints stay without key until an override proves them.
  const legend = recording.cases.legend.map(id => byId(rows, id));
  expect(legend.every(r => r.nameEn === 'Synthetic Champion 2, Synthetic Legend 2' && !cm(r) && !r.priceKeys.length)).toBe(true);
  expect(recording.cases.multi.map(id => cm(byId(rows, id)))).toEqual([undefined, undefined]);
  const logs = c.logs.map(l => JSON.parse(l) as Record<string, unknown>);
  expect(logs.find(l => l.ambiguous)?.ambiguous).toEqual(expect.arrayContaining([productOf('Synthetic Card 4, Synthetic Title 4'), productOf('Synthetic Champion 2, Synthetic Legend 2')]));
  expect(logs.find(l => l.unmatched)?.unmatched).toEqual([recording.cases.token[0]]);
  expect(logs.find(l => l.unmappedExpansion)?.unmappedExpansion).toBe('6322');
  expect(cardRows(rows).flatMap(r => r.sourceKeys).some(k => k.externalId === recording.cases.promo[0] || k.externalId === recording.cases.token[0])).toBe(false);
});

const print = (id: string, code: string, name: string, extra: Record<string, unknown> = {}) => ({ id, publicCode: code, name, set: { id: code.split('-')[0], label: 'Synthetic Set' }, rarity: 'Rare', legend: false, ...extra });
const product = (id: string, name: string, exp = '6286') => ({ idProduct: id, name, idExpansion: exp });
test('matching rules: legend without tags, fallback, unknown expansion, normalized punctuation', () => {
  const c = moduleContext({});
  const ps = [print('a', 'OGN-001', 'Synthetic Legend', { legend: true, tags: [] }), print('b', 'OGN-002', 'Synthetic Spell', { subtitle: 'Synthetic Champion' }), print('c', 'OGN-003', 'Synthetic’s Card')];
  expect([...matchSingles(ps, [product('1', 'Synthetic Legend'), product('2', 'Synthetic Spell'), product('3', "Synthetic's Card"), product('4', 'Synthetic Spell', '99999')], c.ctx, {}).mapping])
    .toEqual([['a', '1'], ['b', '2'], ['c', '3']]);
  expect(c.logs.join()).toContain('unmappedExpansion');
  // Equal counts are not proof of print identity: no pairing by order.
  expect(matchSingles([print('a', 'OGN-001', 'Synthetic'), print('b', 'OGN-001a', 'Synthetic')], [product('1', 'Synthetic'), product('2', 'Synthetic')], c.ctx, {}).mapping.size).toBe(0);
  expect(matchSingles([print('a', 'OGN-001', 'Synthetic')], [product('1', 'Synthetic'), product('1', 'Synthetic')], c.ctx, {}).mapping.size).toBe(0);
});

test('overrides before the rules: assign a multi group, null blocks, unknown and duplicated targets are ignored', () => {
  const ps = [print('a', 'OGN-001', 'Synthetic'), print('b', 'OGN-001a', 'Synthetic'), print('c', 'OGN-002', 'Other')];
  const ss = [product('1', 'Synthetic'), product('2', 'Synthetic'), product('3', 'Other')]; const c = moduleContext({});
  expect([...matchSingles(ps, ss, c.ctx, { '1': 'b', '2': 'a' }).mapping]).toEqual([['b', '1'], ['a', '2'], ['c', '3']]);
  expect([...matchSingles(ps, ss, c.ctx, { '3': null }).mapping]).toEqual([]);
  expect(matchSingles(ps, ss, c.ctx, { '1': 'unknown' }).mapping.size).toBe(1);
  expect(matchSingles(ps, ss, c.ctx, { '1': 'c', '2': 'c' }).mapping.size).toBe(1);
  expect(c.logs.join()).toContain('invalidOverride');
});

test('fewer prints than announced, invalid prints and empty pages never complete sets; malformed page fails; duplicates are dropped', async () => {
  const partial = moduleContext(fixture());
  expect((await collect(riftbound, partial.ctx)).some(r => r.type === 'set-complete')).toBe(false);
  expect(partial.logs.some(l => l.includes('partial'))).toBe(true);
  const empty = fixture(); (empty[galleryUrl(GALLERY_PAGE)] as Page).data = [];
  expect((await collect(riftbound, moduleContext(empty).ctx)).some(r => r.type === 'set-complete')).toBe(false);
  await expect(collect(riftbound, moduleContext({ ...fixture(), [galleryUrl(0)]: { data: [] } }).ctx)).rejects.toThrow();
  const bad = complete([{ id: 'bad' }]); (bad[galleryUrl(0)] as Page).metadata.totalItems--;
  const c = moduleContext(bad); const rows = await collect(riftbound, c.ctx);
  expect(c.logs.some(l => l.includes('invalid'))).toBe(true);
  // An invalid print is no explained gap: no automatic key at all.
  expect(cm(byId(rows, recording.cases.unique[0]))).toBeUndefined();
  expect(rows.some(r => r.type === 'set-complete')).toBe(false);
  // A wrong set prefix is invalid too.
  const wrong = complete(); const first = (wrong[galleryUrl(0)] as Page).data[0]; first.publicCode = 'SFD-148/298';
  expect((await collect(riftbound, moduleContext(wrong).ctx)).some(r => r.type === 'set-complete')).toBe(false);
  // The gallery pages by offset and repeats a print at a page border (measured): dropped, still complete.
  const dup = complete(); const page = dup[galleryUrl(0)] as Page; page.data.push(structuredClone(page.data[0]));
  const dupRows = await collect(riftbound, moduleContext(dup).ctx);
  expect(cardRows(dupRows)).toHaveLength(page.data.length - 1);
  expect(dupRows.some(r => r.type === 'set-complete')).toBe(true);
});

test('complete snapshot and unchanged hash skip cards; refresh reloads a set; abort makes no requests', async () => {
  const d = complete(); const rows = await collect(riftbound, moduleContext(d).ctx); const sets = rows.filter(r => r.type === 'set');
  const c = moduleContext(d);
  c.ctx.known.setState = async key => { const set = sets.find(s => s.keys[0].externalId === key.externalId)!; return { status: 'complete', itemCount: set.itemCount!, detailHash: set.detailHash!, detailsAt: 'now' }; };
  expect(cardRows(await collect(riftbound, c.ctx))).toEqual([]);
  c.ctx.known.setsToRefresh = async () => [sets[0].keys[0]];
  expect(cardRows(await collect(riftbound, c.ctx)).length).toBeGreaterThan(0);
  const a = new AbortController(); a.abort(); const aborted = moduleContext(d);
  await expect(collect(riftbound, { ...aborted.ctx, signal: a.signal })).rejects.toThrow();
  expect(aborted.calls).toEqual([]);
});

const tmp = useTmpDir(); const cleanup = useCleanup();
async function sync(db: Awaited<ReturnType<typeof catalogDb>>, module = riftbound, data = complete()) {
  const rows = await collect(module, moduleContext(data).ctx);
  for (let i = 0; i < rows.length; i += 500) applyBatch(db, createApplyRun(module, { now: new Date() }), rows.slice(i, i + 500));
}
const keysOf = (db: Awaited<ReturnType<typeof catalogDb>>, galleryId: string) => {
  const itemId = db.select().from(catalogSourceKey).all().find(k => k.source === 'riotgallery' && k.externalId === galleryId)!.itemId;
  return { source: db.select().from(catalogSourceKey).all().filter(k => k.itemId === itemId && k.source === 'cardmarket').map(k => k.externalId),
    price: [...new Set(db.select().from(catalogPriceKey).all().filter(k => k.itemId === itemId).map(k => k.externalId))] };
};
test('override repair over three syncs: match, null releases source and price keys, another print takes them', async () => {
  const db = await catalogDb(tmp(), cleanup); db.insert(catalogGame).values({ id: 'riftbound', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const [unique] = recording.cases.unique; const p = productOf('Synthetic Card 0, Synthetic Title 0'); const other = recording.cases.multi[0];
  await sync(db);
  expect(keysOf(db, unique)).toEqual({ source: [p], price: [p] });
  await sync(db, createRiftbound({ [p]: null }));
  expect(keysOf(db, unique)).toEqual({ source: [], price: [] });
  await sync(db, createRiftbound({ [p]: other }));
  expect(keysOf(db, other)).toEqual({ source: [p], price: [p] });
  expect(keysOf(db, unique)).toEqual({ source: [], price: [] });
  // A direct move from the matched print to another one also lands in a single sync.
  const db2 = await catalogDb(tmp(), cleanup); db2.insert(catalogGame).values({ id: 'riftbound', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  await sync(db2); await sync(db2, createRiftbound({ [p]: other }));
  expect(keysOf(db2, other)).toEqual({ source: [p], price: [p] });
  expect(keysOf(db2, unique)).toEqual({ source: [], price: [] });
  expect(db2.select().from(catalogCandidate).all()).toEqual([]);
});

test('existing sealed objects keep their IDs and price keys after the switch to full', async () => {
  const db = await catalogDb(tmp(), cleanup); db.insert(catalogGame).values({ id: 'riftbound', kind: 'sealed', enabled: true, updatedAt: 'now' }).run();
  const sealedOnly = createSealedModule(manifest);
  applyBatch(db, createApplyRun(sealedOnly, { now: new Date() }), await collect(sealedOnly, moduleContext(responses).ctx));
  const before = db.select().from(catalogItem).all().map(i => [i.id, i.nameEn, i.category]).sort();
  const prices = db.select().from(catalogPriceKey).all().map(k => [k.itemId, k.externalId, k.field]).sort();
  expect(before.length).toBeGreaterThan(5);
  await sync(db);
  expect(db.select().from(catalogItem).all().filter(i => i.kind === 'sealed').map(i => [i.id, i.nameEn, i.category]).sort()).toEqual(before);
  expect(db.select().from(catalogPriceKey).all().filter(k => before.some(([id]) => id === k.itemId)).map(k => [k.itemId, k.externalId, k.field]).sort()).toEqual(prices);
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
});

// Gegenlesen PR #129, Fund 3: Eindeutigkeit gilt für die ganze Gruppe vor den Overrides.
test('an override never makes the rest of a several-print group look unique', () => {
  const c = moduleContext({});
  const ab = [print('a', 'OGN-001', 'Synthetic'), print('b', 'OGN-001a', 'Synthetic')];
  expect([...matchSingles(ab, [product('1', 'Synthetic'), product('2', 'Synthetic')], c.ctx, { '1': 'a' }).mapping]).toEqual([['a', '1']]);
  expect([...matchSingles([ab[0]], [product('1', 'Synthetic'), product('2', 'Synthetic')], c.ctx, { '1': null }).mapping]).toEqual([]);
  // The prints of a several-print group must release every product of the group they do not hold by override.
  const { released } = matchSingles([ab[0]], [product('1', 'Synthetic'), product('2', 'Synthetic')], c.ctx, {});
  expect(released.get('a')).toEqual(['1', '2']);
  expect(matchSingles(ab, [product('1', 'Synthetic'), product('2', 'Synthetic')], c.ctx, { '1': 'a' }).released.get('a')).toEqual(['2']);
});

// Gegenlesen PR #129, Fund 1 (Entscheid Orchestrator nach der Nachprüfung): bei unerklärter Lücke gegen totalItems nur normale Drucke
// automatisch zuordnen (ohne `a` und `*`), nur bei genau einem Druck und einem Produkt der Gruppe; kein set-complete.
function withGap(drop: string, extraPrints = 0) {
  const d = complete(); const page = d[galleryUrl(0)] as Page; const total = page.data.length;
  for (let i = 1; i <= extraPrints; i++) page.data.push({ ...structuredClone(page.data[1]), id: `unl-${i}-999`, publicCode: `UNL-${String(i).padStart(3, '0')}/999`, name: `Synthetic Filler ${i}`, set: { label: 'Card Set', value: { id: 'UNL', label: 'Synthetic Set UNL' } } });
  page.data = page.data.filter(p => p.id !== drop);
  const single = products(d); single.splice(single.findIndex(p => String(p.idProduct) === productOf('Synthetic Card 4, Synthetic Title 4')), 1);
  page.metadata.totalItems = total + extraPrints; return d;
}
const remaining = (d: Record<string, unknown>) => String(products(d).find(p => p.name === 'Synthetic Card 4, Synthetic Title 4')!.idProduct);
test('with an unexplained gap only a normal print gets an automatic key, an `a` or `*` print never; no set completes', async () => {
  const [normal, alternative] = recording.cases.multi;
  for (const extra of [0, 100]) {
    // A normal present, alternative B missing, one product P: A gets P (residual risk: Cardmarket lists only the special version).
    const d = withGap(alternative, extra); const c = moduleContext(d); const rows = await collect(riftbound, c.ctx);
    expect(cm(byId(rows, normal)), String(extra)).toBe(remaining(d));
    expect(cm(byId(rows, recording.cases.unique[0])), String(extra)).toBe(productOf('Synthetic Card 0, Synthetic Title 0'));
    expect(rows.some(r => r.type === 'set-complete'), String(extra)).toBe(false);
    expect(c.logs.some(l => l.includes('partial'))).toBe(true);
    // The `a` print alone (normal print missing) stays without key; so does a `*` print alone (legend group reduced to it).
    const e = withGap(normal, extra); const alt = await collect(riftbound, moduleContext(e).ctx);
    expect(cm(byId(alt, alternative)), String(extra)).toBeUndefined();
    expect(alt.some(r => r.type === 'set-complete')).toBe(false);
  }
  // Codex' counterexample at the real counts: 1,416 announced, 1,408 delivered, the alternative print alone gets nothing.
  const real = withGap(normal); const realPage = real[galleryUrl(0)] as Page;
  while (realPage.data.length < 1408) { const i = realPage.data.length; realPage.data.push({ ...structuredClone(realPage.data[1]), id: `unl-${i}-999`, publicCode: `UNL-${String(i).padStart(4, '0')}/9999`, name: `Synthetic Filler ${i}`, set: { label: 'Card Set', value: { id: 'UNL', label: 'Synthetic Set UNL' } } }); }
  realPage.metadata.totalItems = 1416;
  const realRows = await collect(riftbound, moduleContext(real).ctx);
  expect(cm(byId(realRows, alternative))).toBeUndefined();
  expect(realRows.some(r => r.type === 'set-complete')).toBe(false);
  const star = complete(); const page = star[galleryUrl(0)] as Page; const [starId, ...others] = recording.cases.legend;
  page.data = page.data.filter(p => !others.includes(p.id as string));
  const legendName = 'Synthetic Champion 2, Synthetic Legend 2'; const keep = productOf(legendName);
  (star[singlesUrl] as { products: { name: string; idProduct: number }[] }).products = products(star).filter(p => p.name !== legendName || String(p.idProduct) === keep);
  expect(starId).toContain('star');
  expect(cm(byId(await collect(riftbound, moduleContext(star).ctx), starId))).toBeUndefined();
  // Without a gap the same reduced group is matched (complete snapshot, earlier rule).
  page.metadata.totalItems = page.data.length;
  expect(cm(byId(await collect(riftbound, moduleContext(star).ctx), starId))).toBe(keep);
});

// Gegenlesen PR #129, Fund 2: wird eine zuvor eindeutige Gruppe mehrdeutig, verliert ihr Druck Quell- und Preisschlüssel.
test('a group that becomes ambiguous releases its earlier automatic key over three syncs; an unrelated card keeps its key', async () => {
  const db = await catalogDb(tmp(), cleanup); db.insert(catalogGame).values({ id: 'riftbound', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const [unique, unrelated] = recording.cases.unique; const p = productOf('Synthetic Card 0, Synthetic Title 0'); const q = productOf('Synthetic Card 1');
  await sync(db);
  expect(keysOf(db, unique)).toEqual({ source: [p], price: [p] });
  const second = () => { const d = complete(); products(d).push({ idProduct: 999001, idExpansion: 6286, name: 'Synthetic Card 0, Synthetic Title 0' }); return d; };
  await sync(db, riftbound, second());
  expect(keysOf(db, unique)).toEqual({ source: [], price: [] });
  expect(keysOf(db, unrelated)).toEqual({ source: [q], price: [q] });
  await sync(db, riftbound, second());
  expect(keysOf(db, unique)).toEqual({ source: [], price: [] });
  expect(keysOf(db, unrelated)).toEqual({ source: [q], price: [q] });
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
});

test('CardTrader-evidenced OGN-066a override retains source and price keys after two syncs', async () => {
  // Blueprint 345245 → Cardmarket 847187; TCGplayer 652843 Number 066a/298, measurement 2026-11-26.
  const db = await catalogDb(tmp(), cleanup);
  db.insert(catalogGame).values({ id: 'riftbound', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  await sync(db, mappedRiftbound);
  expect(keysOf(db, 'ogn-066a-298')).toEqual({ source: ['847187'], price: ['847187'] });
  const item = db.select().from(catalogSourceKey).all().find(k => k.source === 'riotgallery' && k.externalId === 'ogn-066a-298')!.itemId;
  await sync(db, mappedRiftbound);
  expect(keysOf(db, 'ogn-066a-298')).toEqual({ source: ['847187'], price: ['847187'] });
  expect(db.select().from(catalogSourceKey).all().find(k => k.source === 'riotgallery' && k.externalId === 'ogn-066a-298')!.itemId).toBe(item);
  expect(db.select().from(catalogCandidate).all()).toEqual([]);
});
