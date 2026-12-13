import { beforeEach, expect, test, vi } from 'vitest';
import { resolve } from 'node:path';
import { z } from 'zod';
import { collectionDb } from '../helpers/collection';
import { useCleanup, useTmpDir } from '../helpers/tmp';
import { addEntry, listEntries } from '../../src/core/collection/commands';
import { deleteUserChecked } from '../../src/core/auth/account';
import { userTables, checkClassification } from '../../src/core/userdata/registry';
import { createScheduler } from '../../src/core/jobs/scheduler';
import { createAddonApi } from '../helpers/addons';
import { registerAddonForTests, initializeAddons, setAddonEnabled, addonPages, registerAddonJobs } from '../../src/core/addons/host';
import { testAddon, copyEntry } from '../fixtures/addons/test-addon';
import * as addonHost from '../../src/core/addons/host';
import { registeredAddons } from '../../src/core/addons/registry';
import { snapshotAll } from '../../src/core/pricing/snapshot';
import type { AddonApi } from '../../src/core/addons/public';

const tmp = useTmpDir(); const cleanup = useCleanup();
const PAGE = { title: 'Probe', blocks: [] };
let data: Awaited<ReturnType<typeof collectionDb>>;
beforeEach(async () => {
  data = await collectionDb(tmp(), cleanup);
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle'));
  await initializeAddons(data.db);
  await setAddonEnabled(data.a, 'test', true);
});

test('reads only own user and writes core data only via commands', async () => {
  await addEntry(data.a, data.input); await addEntry(data.b, { ...data.input, note: 'secret' });
  const api = createAddonApi('test', data.a);
  expect(await api.listEntries!()).toHaveLength(1);
  expect(JSON.stringify(await api.listEntries!())).not.toContain('secret');
  await copyEntry(api);
  expect((await listEntries(data.a))[0].quantity).toBe(3);
  expect((await listEntries(data.b))[0].quantity).toBe(1);
  await expect(api.updateEntry!((await listEntries(data.b))[0].id, { quantity: 5 })).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await expect(api.addEntry!({ ...data.input, quantity: 10001 })).rejects.toMatchObject({ body: { code: 'INVALID_QUANTITY' } });
  expect(api).not.toHaveProperty('db'); expect(api).not.toHaveProperty('ctx');
});
test('P2: public surface cannot forge a context to read, change or write another account', async () => {
  await addEntry(data.b, { ...data.input, note: 'victim' });
  const [entry] = await listEntries(data.b);
  const publicSurface = await import('../../src/core/addons/public');
  const factory = Reflect.get(publicSurface, 'createAddonApi') as typeof createAddonApi | undefined;
  let leaked = false;
  if (factory) {
    const forged = factory('test', { userId: 'b', role: 'admin', db: data.db });
    leaked = (await forged.listEntries!()).some(e => e.id === entry.id);
    await forged.updateEntry!(entry.id, { quantity: 7 });
    await forged.rows('addon_test_notes').insert({ text: 'forged' });
  }
  expect({ leaked, quantity: (await listEntries(data.b))[0].quantity,
    rows: await createAddonApi('test', data.b).rows('addon_test_notes').list() }).toEqual({ leaked: false, quantity: 1, rows: [] });
  expect(factory).toBeUndefined();
});
test('core page dispatch passes only a bound API to the declared addon handler', async () => {
  await addEntry(data.a, { ...data.input, note: 'own' }); await addEntry(data.b, { ...data.input, note: 'victim' });
  const run = Reflect.get(addonHost, 'runAddonPage'); expect(run).toBeTypeOf('function');
  expect(await run(data.a, 'test', '/test')).toEqual({ title: 'Test', blocks: [{ type: 'table', columns: ['note', 'quantity'], rows: [['own', 1]] }] });
  await expect(run(data.a, 'test', '/undeclared')).rejects.toMatchObject({ body: { code: 'NOT_FOUND' } });
  await setAddonEnabled(data.a, 'test', false);
  await expect(run(data.a, 'test', '/test')).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
});
test('rows() scoped to user and own tables; caller cannot set id or owner', async () => {
  const a = createAddonApi('test', data.a).rows('addon_test_notes');
  const b = createAddonApi('test', data.b).rows('addon_test_notes');
  const row = await b.insert({ id: 'forged', owner: 'a', text: 'secret' });
  expect(row.id).not.toBe('forged'); expect(row.owner).toBe('b');
  expect(await a.list()).toEqual([]);
  await a.update(String(row.id), { owner: 'a', text: 'changed' }); await a.delete(String(row.id));
  expect((await b.list())[0].text).toBe('secret');
  await b.update(String(row.id), { id: 'forged', owner: 'a', text: 'ok' });
  expect((await b.list())[0]).toMatchObject({ id: row.id, owner: 'b', text: 'ok' });
  expect(() => createAddonApi('test', data.a).rows('collection_entry')).toThrow();
  expect(() => createAddonApi('test', data.a).rows('addon_other_notes')).toThrow();
  await expect(a.insert({ text: 'ok', 'text) VALUES (1); --': 'bad' })).rejects.toThrow();
});
test('fetch to undeclared host and every redirect off-list rejected', async () => {
  const network = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://evil.example.test/' } }));
  vi.stubGlobal('fetch', network); cleanup(() => vi.unstubAllGlobals());
  const api = createAddonApi('test', data.a);
  await expect(api.fetch('https://evil.example.test/')).rejects.toThrow(); expect(network).not.toHaveBeenCalled();
  await expect(api.fetch('https://allowed.example.test/start', { redirect: 'follow' })).rejects.toThrow();
  expect(network).toHaveBeenCalledTimes(1); expect(network.mock.calls[0][1]?.redirect).toBe('manual');
  network.mockReset().mockResolvedValue(new Response(null, { status: 302, headers: { location: '/again' } }));
  await expect(api.fetch('https://allowed.example.test/start')).rejects.toThrow(); expect(network).toHaveBeenCalledTimes(4);
  network.mockReset().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://[invalid/' } }));
  await expect(api.fetch('https://allowed.example.test/start')).rejects.toMatchObject({ body: { code: 'INVALID_URL' } });
});
test('user job runs per user with own context, instance job has no user context', async () => {
  await addEntry(data.a, data.input);
  const s = createScheduler(data.db, { timezone: 'UTC' }); cleanup(() => s.drain());
  registerAddonJobs(s, data.db);
  expect(await s.runNow('addon:test:daily')).toMatchObject({ status: 'ok' });
  for (const ctx of [data.a, data.b, data.c]) expect(await createAddonApi('test', ctx).rows('addon_test_notes').list()).toMatchObject([{ text: ctx.userId === 'a' ? '1' : '0' }]);
  expect(await s.runNow('addon:test:instance')).toMatchObject({ status: 'ok' });
});
test('disabled: retained API and jobs denied, deletion and registration still include rows', async () => {
  const api = createAddonApi('test', data.b); await api.rows('addon_test_notes').insert({ text: 'kept' });
  const rows = api.rows('addon_test_notes');
  const s = createScheduler(data.db, { timezone: 'UTC' }); cleanup(() => s.drain()); registerAddonJobs(s, data.db);
  await setAddonEnabled(data.a, 'test', false);
  expect(() => createAddonApi('test', data.b)).toThrow(); await expect(rows.list()).rejects.toThrow();
  expect(() => api.rows('addon_test_notes')).toThrow();
  expect(await s.runNow('addon:test:daily')).toMatchObject({ status: 'ok' });
  expect(data.db.$client.prepare('SELECT count(*) AS n FROM addon_test_notes').get()).toEqual({ n: 1 });
  expect(userTables().find(t => t.table === 'addon_test_notes')).toMatchObject({ deleteOrder: 50, match: { column: 'owner' } });
  deleteUserChecked(data.db, 'b'); expect(data.db.$client.prepare('SELECT count(*) AS n FROM addon_test_notes').get()).toEqual({ n: 0 });
  expect(addonPages(data.db)).toEqual([]);
});
test('settings and pages, migrations idempotent, all tables classified', async () => {
  expect(createAddonApi('test', data.a).settings()).toEqual({ greeting: 'hello' });
  expect(addonPages(data.db)).toMatchObject([{ addonId: 'test', path: '/test' }]);
  await initializeAddons(data.db);
  expect(checkClassification((data.db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as {name:string}[]).map(t => t.name))).toEqual([]);
  expect(data.db.$client.prepare('SELECT migrated_version FROM addon_state WHERE addon_id=?').get('test')).toEqual({ migrated_version: '1.0.0' });
});
test('undeclared readers absent, untrusted contexts cannot mutate binding', async () => {
  registerAddonForTests({ manifest: { ...testAddon.manifest, id: 'minimal', tables: [], permissions: [], jobs: [], settings: z.object({}) }, jobs: {} }, resolve(tmp()));
  await initializeAddons(data.db); await setAddonEnabled(data.a, 'minimal', true);
  expect(createAddonApi('minimal', data.a)).not.toHaveProperty('listEntries');
  const ctx = { ...data.a }; const api = createAddonApi('test', ctx); ctx.userId = 'b';
  await api.rows('addon_test_notes').insert({ text: 'bound' });
  expect(await createAddonApi('test', data.b).rows('addon_test_notes').list()).toEqual([]);
});

test.each(['page', 'page-error', 'job', 'job-error'])('S1: saved API from A is unusable during B: %s', async kind => {
  await addEntry(data.a, { ...data.input, note: 'PRIVATE-A' });
  let saved: AddonApi | undefined; let retainedRows: ReturnType<AddonApi['rows']> | undefined;
  const handler = async (api: AddonApi) => {
    if (!saved) { saved = api; retainedRows = api.rows('addon_test_notes'); if (kind.endsWith('error')) throw new Error('handler failed'); return PAGE; }
    // Account B must not be able to use the handle cached by invocation A.
    await expect(Promise.resolve().then(() => saved!.listEntries!())).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
    await expect(retainedRows!.insert({ text: 'late write' })).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
    expect(() => saved!.settings()).toThrow(); expect(() => saved!.rows('addon_test_notes')).toThrow();
    await expect(saved.fetch('https://allowed.example.test/')).rejects.toThrow();
    return PAGE;
  };
  registerAddonForTests({ ...testAddon, jobs: { ...testAddon.jobs, daily: async ({ api }) => handler(api!) }, pages: { '/test': handler } }, resolve('tests/fixtures/addons/test-addon/drizzle'));
  if (kind.startsWith('page')) {
    const first = addonHost.runAddonPage(data.a, 'test', '/test');
    if (kind.endsWith('error')) await expect(first).rejects.toThrow('handler failed'); else await first;
    await addonHost.runAddonPage(data.b, 'test', '/test');
  } else {
    const scheduler = createScheduler(data.db, { timezone: 'UTC' }); cleanup(() => scheduler.drain()); registerAddonJobs(scheduler, data.db);
    // The scheduler invokes A then B. For the error case it stops after A, so invoke the next run too.
    const first = await scheduler.runNow('addon:test:daily');
    if (kind.endsWith('error')) { expect(first).toMatchObject({ status: 'error' }); expect(await scheduler.runNow('addon:test:daily')).toMatchObject({ status: 'ok' }); }
    else expect(first).toMatchObject({ status: 'ok' });
  }
  expect(await createAddonApi('test', data.a).rows('addon_test_notes').list()).toEqual([]);
});

test('S2: registration snapshots and deeply freezes permissions, hosts, id and nested metadata', async () => {
  const manifest = { ...testAddon.manifest, permissions: [...testAddon.manifest.permissions], hosts: [...testAddon.manifest.hosts], name: { ...testAddon.manifest.name } };
  registerAddonForTests({ ...testAddon, manifest }, resolve('tests/fixtures/addons/test-addon/drizzle'));
  const registered = registeredAddons().find(a => a.addon.manifest.id === 'test')!;
  try { registered.addon.manifest.permissions.push('entries'); } catch { /* immutable */ }
  try { registered.addon.manifest.id = 'changed'; } catch { /* immutable */ }
  try { registered.addon.manifest.hosts.push('evil.example.test'); } catch { /* immutable */ }
  try { registered.addon.manifest.name.de = 'changed'; } catch { /* immutable */ }
  manifest.id = 'source-changed'; manifest.permissions.length = 0; manifest.hosts.push('other.example.test'); manifest.name.de = 'source-changed';
  expect(registered.addon.manifest.id).toBe('test');
  expect(registered.addon.manifest.permissions).toEqual(testAddon.manifest.permissions);
  expect(registered.addon.manifest.hosts).toEqual(testAddon.manifest.hosts);
  expect(registered.addon.manifest.name.de).toBe('Test');
  expect(Object.isFrozen(registered.addon.manifest.permissions)).toBe(true);
  expect(registeredAddons().find(a => a.addon.manifest.id === 'test')).toBe(registered);
  expect(await addonHost.runAddonPage(data.a, 'test', '/test')).toEqual({ title: 'Test', blocks: [{ type: 'table', columns: ['note', 'quantity'], rows: [] }] });
});


test('Spec §12.3: addon values and daily series contain only the bound account sums', async () => {
  await addEntry(data.a, { ...data.input, quantity: 2, purchaseMinor: 123 });
  await addEntry(data.b, { ...data.input, quantity: 7, purchaseMinor: 900 });
  await snapshotAll(new Date('2026-10-22T12:00:00Z'), { db: data.db, timezone: 'Europe/Berlin' });
  const read = async (api: AddonApi) => ({ value: await api.collectionValue!(),
    series: await api.snapshotSeries!({ from: '2026-10-22', to: '2026-10-22' }) });
  // Die Seite liefert ein Ansichtsmodell; die gelesenen Werte hält der Test selbst fest.
  const seen: Awaited<ReturnType<typeof read>>[] = [];
  registerAddonForTests({ ...testAddon, pages: { '/test': async api => { seen.push(await read(api)); return PAGE; } } }, resolve('tests/fixtures/addons/test-addon/drizzle'));
  await addonHost.runAddonPage(data.a, 'test', '/test'); await addonHost.runAddonPage(data.b, 'test', '/test');
  const [a, b] = seen;
  expect(a).toMatchObject({ value: { total: { purchaseFallback: { minor: 246, pieces: 2 }, cost: { minor: 246, pieces: 2 } },
    byGame: { 'demo-game': { purchaseFallback: { minor: 246, pieces: 2 } } }, entries: [{ quantity: 2, minor: 246 }] },
    series: [{ valueMinor: 246, costMinor: 246, pieces: 2, purchaseFallbackMinor: 246 }] });
  expect(b).toMatchObject({ value: { total: { purchaseFallback: { minor: 6300, pieces: 7 } } },
    series: [{ valueMinor: 6300, costMinor: 6300, pieces: 7 }] });
  expect(a.value.entries).toHaveLength(1); expect(a.series).toHaveLength(1);
});

test('C3: a page result must be the view model; anything else is ADDON_PAGE_INVALID, text stays text', async () => {
  const pages: Record<string, unknown> = {
    raw: [{ note: 'x' }], html: { title: 'T', blocks: [{ type: 'html', html: '<b>x</b>' }] },
    extra: { title: 'T', blocks: [], script: 'x' }, ragged: { title: 'T', blocks: [{ type: 'table', columns: ['a', 'b'], rows: [['1']] }] },
    long: { title: 'x'.repeat(121), blocks: [] },
  };
  for (const [name, result] of Object.entries(pages)) {
    registerAddonForTests({ ...testAddon, pages: { '/test': async () => result as never } }, resolve('tests/fixtures/addons/test-addon/drizzle'));
    await expect(addonHost.runAddonPage(data.a, 'test', '/test'), name).rejects.toMatchObject({ body: { code: 'ADDON_PAGE_INVALID' } });
  }
  const ok = { title: '<script>x</script>', blocks: [{ type: 'text', text: '<b>fett</b>\nZeile' }, { type: 'stats', items: [{ label: 'Posten', value: 3 }] }] };
  registerAddonForTests({ ...testAddon, pages: { '/test': async () => ok as never } }, resolve('tests/fixtures/addons/test-addon/drizzle'));
  expect(await addonHost.runAddonPage(data.a, 'test', '/test')).toEqual(ok);
});
