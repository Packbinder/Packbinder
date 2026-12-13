import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { BUILD_WORKER_MS, buildTestWorker, testWorkerDir } from '../../../tests/helpers/catalog-worker';
import { CARD_ID, SET_ID, testKeys, testPackage } from '../../../tests/helpers/catalog-package';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import type { PackageEntry } from '../catalog/package-format';
import * as workers from '../catalog/worker-client';

import type { UserContext } from '../auth/types';
import { addEntry } from '../collection/commands';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import { syncPrices } from '../pricing/import';
import { catalogPrices } from '../pricing/value';
import { itemPriceHistory, priceProfile } from '../pricing/visibility';
import { getRuntime, stopRuntime } from '../runtime';
import { BOOTSTRAP_JOB } from './bootstrap';
import { completeSetup, retrySetupBootstrap, type SetupChoices } from './complete';
import { setupStatus } from './state';

// Plan Preise T3.4 (Spec §6, Abnahme Teil 3 je Profil, ohne Neustart): frische Instanz, Abschluss im Assistenten, danach die
// echte Kette catalog-sync → price-sync über Scheduler und Queue. Das Paket liest der gebaute Worker; den Preisabruf macht der
// echte Import (`syncPrices`) im Testprozess, weil der Worker-Thread keinen Fetch-Haken hat. Die Quelle ist ein synthetischer
// Cardmarket-Guide, nie das Netz. Abbruch mit Standards, zweiter Aufruf und Nicht-Admin deckt E2E (T3.2) ab.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
beforeAll(buildTestWorker, BUILD_WORKER_MS);

// Paket mit Cardmarket-Schlüssel: demo-game liest Preise nur aus dem Cardmarket-Guide (idGame 999, Produkt 100, Variante `plain`).
const rows: PackageEntry[] = [
  { id: SET_ID, kind: 'set', keyOnly: false, keys: [{ source: 'demo-source', externalId: 'SET', status: 'active' }], priceKeys: [], fields: { code: { value: 'SET', origin: 'demo-source' }, nameEn: { value: 'Synthetic Set', origin: 'demo-source' } } },
  { id: CARD_ID, kind: 'card', setId: SET_ID, numberKey: '1', variants: ['plain'], keyOnly: false,
    keys: [{ source: 'demo-source', externalId: 'card-1', status: 'active' }, { source: 'cardmarket', externalId: '100', status: 'active' }],
    priceKeys: [{ variant: 'plain', source: 'cardmarket', externalId: '100', field: 'trend' }],
    fields: { number: { value: '1', origin: 'demo-source' }, variants: { value: ['plain'], origin: 'demo-source' }, nameEn: { value: 'Synthetic Card', origin: 'demo-source' } } },
];
const GUIDE = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_999.json';

/** Synthetische Quelle: `fail` lässt den nächsten Abruf mit HTTP 500 scheitern. */
function guideSource() {
  const state = { fail: false, calls: 0 };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input); state.calls++;
    if (url !== GUIDE) throw new Error(`unerwarteter Abruf: ${url}`);
    if (state.fail) { state.fail = false; return new Response('down', { status: 500 }); }
    return Response.json({ version: 1, createdAt: '2026-10-25T02:00:00+0200', priceGuides: [{ idProduct: 100, idCategory: 1, trend: 12.34, avg7: 12.1, avg30: 11.9 }] });
  }) as typeof fetch;
  // Wie die Worker-Aufgabe `prices`: alle eingeschalteten Spiele (oder eines) über den Import der Preisdatei.
  vi.spyOn(workers, 'runPricesInWorker').mockImplementation(async (gameId, signal) => {
    const { db, config } = getRuntime();
    const games = db.select().from(catalogGame).where(eq(catalogGame.enabled, true)).all().filter(g => !gameId || g.id === gameId);
    const results = [];
    for (const game of games) results.push(await syncPrices({ db, gameId: game.id, signal, timezone: config.timezone, fetchImpl }));
    return { migration: null, games: results };
  });
  return state;
}

const env = (pkg: string) => ({ WORKER_DIR: testWorkerDir, CATALOG_UPDATE: 'false', REGISTRATION_OPEN: 'true', CATALOG_PACKAGE_DIR: pkg, CATALOG_PUBLIC_KEYS: testKeys });
const choices = (profile: SetupChoices['profile']): SetupChoices =>
  ({ language: 'de', country: 'DE', games: ['demo-game'], profile, registrationOpen: false, confirmMinAgeDays: 0, confirmMinEntries: 0 });

async function freshInstance(dir = tmp()) {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const pkg = await testPackage(tmp(), { rows });
  const rt = await startTestRuntime({ dir, cleanup, env: env(pkg) });
  const user = await signUpServer(validBody('admin@example.test'));
  const admin: UserContext = { userId: user.user.id, role: 'admin' };
  return { rt, admin, dir, pkg };
}
const settled = () => vi.waitFor(() => expect(['done', 'failed']).toContain(setupStatus(getRuntime().db).bootstrap), { timeout: 20_000, interval: 50 });
const cardId = () => getRuntime().db.select().from(catalogItem).where(and(eq(catalogItem.gameId, 'demo-game'), eq(catalogItem.nameEn, 'Synthetic Card'))).get()?.id;
const prices = async (admin: UserContext) => (await catalogPrices(admin, [cardId()!])).get(cardId()!) ?? [];

test('hobby: the catalog loads; prices only after the first entry and the next fetch', async () => {
  const { rt, admin } = await freshInstance(); const source = guideSource();
  await completeSetup(admin, choices('hobby')); await settled();
  expect(setupStatus(rt.db)).toMatchObject({ bootstrap: 'done', error: null });
  expect(priceProfile(rt.db)).toBe('hobby');
  expect(cardId()).toBeDefined();
  expect(source.calls).toBe(0);
  expect(await prices(admin)).toEqual([]);
  await addEntry(admin, { itemId: cardId()!, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' });
  // Der Posten allein bringt keinen Preis: Hobby lädt nur, was ein Bestand braucht, und erst der nächste Abruf holt ihn.
  expect(await prices(admin)).toEqual([]);
  expect(await rt.scheduler.runNow('price-sync')).toMatchObject({ status: 'ok' });
  expect(await prices(admin)).toEqual([expect.objectContaining({ variant: 'plain', minor: 1234, source: 'cardmarket' })]);
}, 40_000);

test('collector: the catalog loads with current prices for every product, without history', async () => {
  const { rt, admin } = await freshInstance(); guideSource();
  await completeSetup(admin, choices('collector')); await settled();
  expect(setupStatus(rt.db)).toMatchObject({ bootstrap: 'done', error: null });
  expect(priceProfile(rt.db)).toBe('collector');
  expect(await prices(admin)).toEqual([expect.objectContaining({ variant: 'plain', minor: 1234 })]);
  expect(itemPriceHistory(admin, cardId()!, 'plain')).toBeNull();
}, 40_000);

test('pro: additionally the first points in the history', async () => {
  const { rt, admin } = await freshInstance(); guideSource();
  await completeSetup(admin, choices('pro')); await settled();
  expect(setupStatus(rt.db)).toMatchObject({ bootstrap: 'done', error: null });
  expect(await prices(admin)).toEqual([expect.objectContaining({ variant: 'plain', minor: 1234 })]);
  const history = itemPriceHistory(admin, cardId()!, 'plain', { timezone: rt.config.timezone });
  expect(history!.series).toHaveLength(1);
  expect(history!.series[0].points).toEqual([expect.objectContaining({ minor: 1234 })]);
}, 40_000);

// Absturz zwischen Marker und Jobstart: Der Abschluss ist geschrieben (`pending`), der Bootstrap-Job startet nicht mehr.
// Nach dem Neustart setzt die Startaufgabe die Kette fort.
test('a crash between the marker and the job start: the next start runs the chain to done', async () => {
  const { rt, admin, dir, pkg } = await freshInstance(); guideSource();
  const runNow = rt.scheduler.runNow.bind(rt.scheduler);
  vi.spyOn(rt.scheduler, 'runNow').mockImplementation((id, input) => id === BOOTSTRAP_JOB ? new Promise(() => {}) : runNow(id, input));
  await completeSetup(admin, choices('collector'));
  expect(setupStatus(rt.db)).toMatchObject({ completedAt: expect.any(String), bootstrap: 'pending' });
  expect(cardId()).toBeUndefined();
  await stopRuntime();
  const restarted = await startTestRuntime({ dir, cleanup, env: env(pkg) });
  await settled();
  expect(setupStatus(restarted.db)).toMatchObject({ bootstrap: 'done', error: null });
  expect(await prices(admin)).toEqual([expect.objectContaining({ variant: 'plain', minor: 1234 })]);
}, 40_000);

// Gescheiterter Bootstrap: Die Verwaltung zeigt ihn (Komponententest), „Erneut versuchen“ setzt mit price-sync fort.
test('a failed bootstrap stays failed until „retry“, which continues with prices and ends done', async () => {
  const { rt, admin } = await freshInstance(); const source = guideSource(); source.fail = true;
  await completeSetup(admin, choices('collector')); await settled();
  expect(setupStatus(rt.db)).toMatchObject({ bootstrap: 'failed', error: { code: 'SETUP_PRICES_FAILED', step: 'prices' } });
  expect(cardId()).toBeDefined();
  expect(await prices(admin)).toEqual([]);
  expect(await retrySetupBootstrap(admin)).toEqual({});
  await vi.waitFor(() => expect(setupStatus(rt.db)).toMatchObject({ bootstrap: 'done', error: null }), { timeout: 20_000, interval: 50 });
  expect(await prices(admin)).toEqual([expect.objectContaining({ variant: 'plain', minor: 1234 })]);
}, 40_000);
