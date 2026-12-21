import { expect, test } from 'vitest';
import { instanceMeta } from '../db/schema/meta';
import { sourceModuleSchema, type SourceModule } from '../modules/source-module';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { withGuideFile } from './guide-file';
import { requestBudget, SourceBudgetError } from './source-requests';
import { sourceEnabled } from '../settings';
const tmp = useTmpDir(); const cleanup = useCleanup();
// Synthetische Mehrfachquelle (Spec Preise §7.2): eigene Währung, aus per Vorgabe, Budget im Kern.
const multi = (patch: Record<string, unknown> = {}): SourceModule => sourceModuleSchema.parse({
  id: 'demo-multi', attribution: { de: 'Synthetisch', en: 'Synthetic' }, url: 'https://example.test', license: 'CC0', models: ['a'], packageFields: [],
  minIntervalMs: 100, hosts: ['example.test'], currency: 'XTS', defaultEnabled: false, requestBudget: { perDay: 3 },
  capabilities: { catalog: false, productList: false, prices: { fields: { market: { currency: 'XTS' } } } }, ...patch,
});

test('contract: currency of the source matches every price field; defaultEnabled defaults to on', () => {
  expect(multi().currency).toBe('XTS'); expect(multi().defaultEnabled).toBe(false);
  expect(sourceModuleSchema.parse({ ...multi(), defaultEnabled: undefined }).defaultEnabled).toBe(true);
  expect(sourceModuleSchema.safeParse({ ...multi(), currency: 'EUR' }).success).toBe(false);
  expect(sourceModuleSchema.safeParse({ ...multi(), currency: undefined }).success).toBe(false);
  expect(sourceModuleSchema.safeParse({ ...multi(), requestBudget: { perDay: 0 } }).success).toBe(false);
  expect(sourceModuleSchema.safeParse({ ...multi(), currency: undefined, capabilities: { catalog: true, productList: false, prices: { fields: {} } } }).success).toBe(true);
});

test('bounded multi-fetch: text and JSON per request, shared minimum interval across runs, User-Agent, every request counts', async () => {
  const source = multi({ requestBudget: { perDay: 10 } }); const calls: { url: string; agent: string | null }[] = [];
  // Ein Protokoll für Budget und Abruf: Die Logik garantiert den Abstand beim `take` (nach dem Warten, vor dem Zeitstempel des
  // Abstands); ein Zeitstempel im Fake-fetch käme danach und würde durch Pausen des Prozesses kürzer (TCG-42).
  const events: ('take' | 'fetch')[] = []; const takes: number[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    events.push('fetch'); calls.push({ url: String(url), agent: new Headers(init?.headers).get('User-Agent') });
    return String(url).endsWith('.txt') ? new Response('2026-10-24T20:05:44+0000') : Response.json({ success: true, results: [] });
  }) as typeof fetch;
  const budget = { take() { events.push('take'); takes.push(Date.now()); } };
  const signal = new AbortController().signal;
  const first = await withGuideFile(source, { signal, version: '9.9.9', fetchImpl, budget }, async ctx => [await ctx.readText('https://example.test/last.txt'), await ctx.readJson('https://example.test/a.json')]);
  expect(first).toEqual(['2026-10-24T20:05:44+0000', { success: true, results: [] }]);
  await withGuideFile(source, { signal, version: '9.9.9', fetchImpl, budget }, async ctx => ctx.readJson('https://example.test/b.json'));
  expect(calls.map(c => c.agent)).toEqual(['Packbinder/9.9.9', 'Packbinder/9.9.9', 'Packbinder/9.9.9']);
  // Jeder Abruf zählt genau einmal und erst nach seinem `take`.
  expect(events).toEqual(['take', 'fetch', 'take', 'fetch', 'take', 'fetch']);
  // Gemeinsamer Abstand auch über zwei Läufe (zwei Spiele derselben Quelle).
  for (let n = 1; n < takes.length; n++) expect(takes[n] - takes[n - 1]).toBeGreaterThanOrEqual(95);
  // Ohne Budget kein Mehrfachabruf; fremde Hosts nie.
  await expect(withGuideFile(source, { signal, version: 't', fetchImpl }, async ctx => ctx.readJson('https://example.test/c.json'))).rejects.toThrow(/Budget/);
  await expect(withGuideFile(source, { signal, version: 't', fetchImpl, budget }, async ctx => ctx.readJson('https://evil.test/c.json'))).rejects.toMatchObject({ code: 'SOURCE_NOT_ALLOWED' });
  const single = sourceModuleSchema.parse({ ...multi(), requestBudget: undefined });
  await expect(withGuideFile(single, { signal, version: 't', fetchImpl, budget }, async ctx => ctx.readJson('https://example.test/c.json'))).rejects.toThrow(/Mehrfachabruf/);
});

test('redirects count against the budget and a failed take stops before the request', async () => {
  const source = multi(); let n = 0;
  const fetchImpl = (async () => (n++ === 0 ? new Response(null, { status: 302, headers: { location: 'https://example.test/final.json' } }) : Response.json({ ok: 1 }))) as typeof fetch;
  let left = 2; const budget = { take() { if (left-- <= 0) throw new SourceBudgetError('demo-multi'); } };
  const signal = new AbortController().signal;
  expect(await withGuideFile(source, { signal, version: 't', fetchImpl, budget }, async ctx => ctx.readJson('https://example.test/start.json'))).toEqual({ ok: 1 });
  expect(n).toBe(2);
  await expect(withGuideFile(source, { signal, version: 't', fetchImpl, budget }, async ctx => ctx.readJson('https://example.test/again.json'))).rejects.toMatchObject({ code: 'SOURCE_BUDGET_EXHAUSTED' });
  expect(n).toBe(2);
});

test('24-hour sliding budget in the main file: survives midnight and a restart, frees after the window', async () => {
  const db = await catalogDb(tmp(), cleanup);
  const at = (iso: string) => new Date(iso);
  const budget = (now: string) => requestBudget(db, multi(), () => at(now));
  for (const time of ['2026-10-24T23:10:00Z', '2026-10-24T23:20:00Z', '2026-10-24T23:50:00Z']) budget(time).take();
  // Nach Mitternacht: kein Tageswechsel, das Fenster gleitet.
  expect(() => budget('2026-10-25T00:05:00Z').take()).toThrow(SourceBudgetError);
  // Neustart: ein neuer Budget-Leser sieht denselben Stand aus der Hauptdatei.
  expect(() => requestBudget(db, multi(), () => at('2026-10-25T12:00:00Z')).take()).toThrow(/SOURCE_BUDGET_EXHAUSTED|Budget/);
  // Erst wenn die Stunde der ersten Anfragen ganz aus dem Fenster ist, gibt es wieder Anfragen (konservativ, nie mehr als erlaubt).
  expect(() => budget('2026-10-25T23:30:00Z').take()).toThrow(SourceBudgetError);
  budget('2026-10-26T00:00:01Z').take();
  const stored = db.select().from(instanceMeta).all().filter(r => r.key.startsWith('source:demo-multi:'));
  expect(stored).toHaveLength(1);
  expect(Object.keys(JSON.parse(stored[0].value))).toEqual(['2026-10-26T00']);
});

test('sourceEnabled uses defaultEnabled when nothing is stored', async () => {
  const db = await catalogDb(tmp(), cleanup);
  expect(sourceEnabled(db, 'demo-source')).toBe(true);
  expect(sourceEnabled(db, 'demo-multi', multi())).toBe(false);
  db.insert(instanceMeta).values({ key: 'source:demo-multi:enabled', value: 'true' }).run();
  expect(sourceEnabled(db, 'demo-multi', multi())).toBe(true);
});
