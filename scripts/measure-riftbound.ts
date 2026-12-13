// Live measurement (Spec Riftbound §4, Abnahme 4), never imported by tests. Only public source data; no production instance.
// Counts per rule: Cardmarket singles in the six main expansions, found by name, matched alone, held by several prints, overrides.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { galleryUrl, GALLERY_PAGE, riftbound } from '../modules/games/riftbound/loader';
import { expansions } from '../modules/games/riftbound/expansions';
import { sources } from '../modules/sources';
import { createSourceFetcher } from '../src/core/catalog/fetch';
import type { CatalogRecord } from '../src/core/catalog/records';
async function main() {
  const output = process.argv[2]; if (!output) throw Error('Usage: tsx scripts/measure-riftbound.ts <output.json>');
  const folder = await mkdtemp(join(tmpdir(), 'riftbound-measure-'));
  try {
    const signal = new AbortController().signal; const logs: Record<string, unknown>[] = []; const records: CatalogRecord[] = [];
    const f = createSourceFetcher({ sources, cacheDir: folder, version: '0.1.0', signal });
    for await (const row of riftbound.load({ fetchJson: f.fetchJson, known: { setState: async () => null, setsToRefresh: async () => [] }, signal, log: s => logs.push(JSON.parse(s)) })) records.push(row);
    const singles = (await f.fetchJson('cardmarket', 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_22.json') as { createdAt?: string; products: { idProduct: number; idExpansion: number }[] });
    const gallery = await f.fetchJson('riotgallery', galleryUrl(0)) as { metadata: { totalItems: number; resultsUpdatedAt?: string } };
    // Same cached pages as the loader (no new request): which card type marks legends (Spec §2.2, Befund 6).
    const types = new Map<string, number>();
    for (let from = 0; from < gallery.metadata.totalItems; from += GALLERY_PAGE) for (const p of (await f.fetchJson('riotgallery', galleryUrl(from)) as { data: { cardType?: { type?: { id: string }[] } }[] }).data) {
      const id = p.cardType?.type?.[0]?.id ?? '(leer)'; types.set(id, (types.get(id) ?? 0) + 1);
    }
    const cards = records.filter((r): r is Extract<CatalogRecord, { type: 'card' }> => r.type === 'card');
    const list = (event: string) => logs.filter(l => Array.isArray(l[event])).flatMap(l => l[event] as string[]);
    const main = singles.products.filter(p => expansions[String(p.idExpansion)]);
    const mapped = cards.filter(c => c.priceKeys.length).length; const ambiguous = list('ambiguous').length; const unmatched = list('unmatched').length;
    const byExpansion = (ids: string[]) => Object.fromEntries(Object.keys(expansions).map(e => [expansions[e], ids.filter(id => String(singles.products.find(p => String(p.idProduct) === id)?.idExpansion) === e).length]));
    const summary = {
      recordedAt: new Date().toISOString(), singlesCreatedAt: singles.createdAt ?? null, galleryUpdatedAt: gallery.metadata.resultsUpdatedAt ?? null,
      gallery: { announced: gallery.metadata.totalItems, prints: cards.length, sets: records.filter(r => r.type === 'set').length, legends: types.get('legend') ?? 0, cardTypes: Object.fromEntries(types) },
      singles: { total: singles.products.length, rule1MainExpansions: main.length, otherExpansions: singles.products.length - main.length },
      rule2FoundByName: main.length - unmatched, rule2FallbackPrints: logs.reduce((n, l) => n + Number(l.fallbackName ?? 0), 0),
      rule3Matched: mapped, rule3SeveralPrints: ambiguous, rule3Share: Number((ambiguous / main.length).toFixed(3)), rule4Overrides: logs.reduce((n, l) => n + Number(l.overrides ?? 0), 0),
      rule5WithoutPrint: unmatched, perSet: { matched: Object.fromEntries(Object.values(expansions).map(code => [code, cards.filter(c => c.setKey.externalId === code && c.priceKeys.length).length])), severalPrints: byExpansion(list('ambiguous')), withoutPrint: byExpansion(list('unmatched')) },
      unmappedExpansions: logs.filter(l => l.unmappedExpansion !== undefined).map(l => l.unmappedExpansion), partial: logs.some(l => l.partial), unprovenComplete: logs.reduce((n, l) => n + Number(l.unprovenComplete ?? 0), 0), invalid: logs.filter(l => l.invalid).length,
      sealed: records.filter(r => r.type === 'sealed').length,
    };
    assert.equal(new Set(cards.flatMap(c => c.priceKeys.map(p => p.externalId))).size, mapped, 'Duplicate Cardmarket assignment');
    await writeFile(output, JSON.stringify(summary, null, 2) + '\n'); console.log(JSON.stringify(summary));
  } finally { await rm(folder, { recursive: true, force: true }); }
}
void main().catch(e => { console.error(e); process.exitCode = 1; });
