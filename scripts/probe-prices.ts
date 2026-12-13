import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDatabase, closeDatabase } from '../src/core/db/client';
import { runMigrations } from '../src/core/db/migrate';
import { catalogGame, catalogItem, catalogPriceKey } from '../src/core/db/schema/catalog';
import { collectionEntry } from '../src/core/db/schema/collection';
import { user } from '../src/core/db/schema/auth';
import { gameModules } from '../src/core/modules/games';
import { gameSources } from '../src/core/modules/sources';
import { syncPrices } from '../src/core/pricing/import';
import { syntheticGuide } from '../modules/sources/cardmarket/price-guide';
import { productListUrl } from '../modules/sources/cardmarket/product-list';
// Exactly one price-guide request per game. No catalog sync and no product-page requests.
export async function probePrices(gameId: string, output: string) {
  const game = gameModules().find(g => g.manifest.id === gameId); if (!game) throw Error('Unbekanntes Spiel');
  const source = gameSources(game.manifest).find(s => s.priceGuide); if (!source) throw Error('Kein Preis-Guide');
  const dir = await mkdtemp(join(tmpdir(), 'packbinder-price-probe-')); const db = await openDatabase(dir);
  try {
    await runMigrations(db, { migrationsDir: resolve('drizzle') });
    const config = game.manifest.sources[source.id];
    const response = await fetch(productListUrl(Number(config.idGame)), { redirect: 'error' }); if (!response.ok) throw Error(`Produktliste ${response.status}`);
    const list = await response.json() as { products: { idProduct: number; categoryName: string }[] };
    const product = list.products.find(p => game.manifest.sealedCategories.map[p.categoryName]); if (!product) throw Error('Kein Sealed-Beispiel');
    const now = new Date();
    db.insert(catalogGame).values({ id: gameId, kind: game.manifest.kind, enabled: true, updatedAt: now.toISOString() }).run();
    db.insert(user).values({ id: 'probe', email: 'price-probe@example.test', name: 'Synthetic probe', country: 'DE', createdAt: now, updatedAt: now }).run();
    db.insert(catalogItem).values({ id: 'l_probe', gameId, kind: 'sealed', nameEn: 'Synthetic probe', slug: 'synthetic-probe', nameSearch: 'synthetic probe', category: game.manifest.sealedCategories.map[product.categoryName], languages: ['en'], fieldOrigin: {}, createdAt: now.toISOString(), updatedAt: now.toISOString() }).run();
    db.insert(catalogPriceKey).values({ itemId: 'l_probe', variant: '', source: source.id, externalId: String(product.idProduct), field: 'trend' }).run();
    db.insert(collectionEntry).values({ id: 'probe-entry', userId: 'probe', itemId: 'l_probe', quantity: 1, language: 'en', condition: 'sealed', createdAt: now.toISOString(), updatedAt: now.toISOString() }).run();
    const samples: Record<string, unknown>[] = []; let records = 0; const fields = new Set<string>();
    const wrapped = { ...source, async *priceGuide(ctx: Parameters<NonNullable<typeof source.priceGuide>>[0], cfg: Record<string, unknown>) {
      for await (const row of source.priceGuide!(ctx, cfg)) {
        records++; for (const name of Object.keys(row.fields)) fields.add(name);
        if (samples.length < 30) samples.push({ idProduct: Number(row.externalId), ...row.fields });
        yield row;
      }
    } };
    const started = performance.now();
    const result = await syncPrices({ db, gameId, now, signal: new AbortController().signal, sources: [wrapped] });
    const info = result.sources[source.id]; if (info.status !== 'ok') throw Error(info.error ?? info.status);
    const report = { recordedAt: new Date().toISOString(), gameId, requests: { productLists: 1, priceGuides: 1, productPages: 0 }, records, parsedFields: [...fields], neededIds: 1, storedPoints: info.stored, pricesMigrated: result.pricesMigrated, dataCreatedAt: info.dataCreatedAt, elapsedMs: Math.round(performance.now() - started), maxRSSKiB: process.resourceUsage().maxRSS, scope: 'Eine benötigte Sealed-ID; übrige Preise werden nicht gespeichert. Fixture-Zahlen sind synthetisch.' };
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    await writeFile(output.replace(/\.json$/, '-fixture.json'), JSON.stringify(syntheticGuide({ version: 1, createdAt: info.dataCreatedAt!, priceGuides: samples }), null, 2) + '\n');
    console.log(JSON.stringify(report));
  } finally { await closeDatabase(db); await rm(dir, { recursive: true, force: true }); }
}
