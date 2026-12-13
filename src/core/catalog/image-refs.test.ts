import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { catalogGame, catalogItem, catalogSetImport } from '../db/schema/catalog';
import { CATALOG_DETAILS_VERSION } from './apply';
import { syncGame } from './sync';
import pokemonResponses from '../../../modules/games/pokemon/fixtures/responses.json';
import lorcanaResponses from '../../../modules/games/lorcana/fixtures/responses.json';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.restoreAllMocks());

// Spec Bilder B1b, Nachbesserung #76 (1): Bildverweise kommen über den echten Fetcher bei den Loadern an. Ein HTTP-Cache aus der Zeit
// vor dieser Änderung (Bildfelder entfernt, ETag gesetzt) gilt nicht mehr; sonst käme bei `304` der bereinigte Stand zurück und das
// Set stünde ohne Verweise als vollständig aktualisiert da.
const sourceOf = (url: string) => new URL(url).hostname === 'api.tcgdex.net' ? 'tcgdex' : new URL(url).hostname === 'lorcanajson.org' ? 'lorcanajson' : 'cardmarket';
async function oldCache(cacheDir: string, responses: Record<string, unknown>) {
  const strip = (value: unknown): unknown => Array.isArray(value) ? value.map(strip) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).filter(([k]) => !/^(image|images|logo|symbol|pricing|price|prices)$/i.test(k)).map(([k, v]) => [k, strip(v)])) : value;
  for (const [url, data] of Object.entries(responses)) {
    const folder = join(cacheDir, sourceOf(url)); await mkdir(folder, { recursive: true });
    await writeFile(join(folder, `${createHash('sha256').update(url).digest('hex')}.json`), JSON.stringify({ etag: '"old"', modified: null, data: strip(data) }));
  }
}
async function sync(gameId: string, responses: Record<string, unknown>) {
  const dir = tmp(); const db = await catalogDb(dir, cleanup);
  db.insert(catalogGame).values({ id: gameId, kind: 'full', enabled: true, updatedAt: 'now' }).run();
  const cacheDir = join(dir, 'cache/sources'); await oldCache(cacheDir, responses);
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!(url in responses)) return new Response(null, { status: 404 });
    // Der Server kennt den ETag des alten Stands: wer ihn schickt, bekommt 304.
    if (new Headers(init?.headers).get('if-none-match') === '"old"') return new Response(null, { status: 304 });
    return Response.json(responses[url], { headers: { etag: '"new"' } });
  }) as typeof fetch;
  await syncGame({ dataDir: dir, gameId, version: 'test', signal: new AbortController().signal, fetchImpl, cacheDir, sleep: async () => {}, batchSleep: async () => {} });
  return db;
}

test('Pokémon: TCGdex `image` reaches the loader through the fetcher, also over an old sanitized cache', async () => {
  const responses = structuredClone(pokemonResponses) as unknown as Record<string, Record<string, unknown>>;
  for (const [url, value] of Object.entries(responses)) {
    const match = /\/v2\/en\/cards\/(base\d)-(\d+)$/.exec(url);
    if (match) value.image = `https://assets.tcgdex.net/en/base/${match[1]}/${match[2]}`;
  }
  const db = await sync('pokemon', responses);
  const cards = db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).all();
  expect(cards.length).toBeGreaterThan(0);
  expect(cards.every(c => /^base\/base\d\/\d+$/.test(c.imageRef ?? ''))).toBe(true);
  expect(cards.every(c => c.fieldOrigin.imageRef === 'tcgdex')).toBe(true);
  const sets = db.select().from(catalogSetImport).all();
  expect(sets.every(s => s.status === 'complete' && s.detailsVersion === CATALOG_DETAILS_VERSION)).toBe(true);
});

test('Lorcana: LorcanaJSON `images` reach the loader through the fetcher, also over an old sanitized cache', async () => {
  const responses = structuredClone(lorcanaResponses) as unknown as Record<string, { cards?: Record<string, unknown>[] }>;
  const base = 'https://api.lorcana.ravensburger.com/images/en/set3/';
  for (const card of responses['https://lorcanajson.org/files/current/en/allCards.json'].cards!) card.images = { full: `${base}${card.id}_full.jpg`, thumbnail: `${base}${card.id}_thumb.jpg` };
  const db = await sync('lorcana', responses);
  const cards = db.select().from(catalogItem).where(eq(catalogItem.kind, 'card')).all();
  expect(cards.length).toBeGreaterThan(0);
  expect(cards.every(c => /^en\/set3\/\d+_full\.jpg\|en\/set3\/\d+_thumb\.jpg$/.test(c.imageRef ?? ''))).toBe(true);
  const sets = db.select().from(catalogSetImport).all();
  expect(sets.length).toBeGreaterThan(0);
  expect(sets.every(s => s.status === 'complete' && s.detailsVersion === CATALOG_DETAILS_VERSION)).toBe(true);
});
