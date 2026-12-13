// Deliberately hand-built packages, independent of the production builder.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash, sign } from 'node:crypto';
import type { PackageEntry } from '../../src/core/catalog/package-format';
export const testKeys = resolve('tests/fixtures/catalog-keys/trusted');
export const SET_ID = '01K80000000000000000000001';
export const CARD_ID = '01K80000000000000000000002';
export function packageRows(): PackageEntry[] { return [
  { id: SET_ID, kind: 'set', keyOnly: false, keys: [{ source: 'demo-source', externalId: 'SET', status: 'active' }], priceKeys: [], fields: { code: { value: 'SET', origin: 'demo-source' }, nameEn: { value: 'Synthetic Set', origin: 'demo-source' } } },
  { id: CARD_ID, kind: 'card', setId: SET_ID, numberKey: '1', variants: ['normal'], keyOnly: false, keys: [{ source: 'demo-source', externalId: 'card-1', status: 'active' }], priceKeys: [{ variant: 'normal', source: 'demo-source', externalId: 'card-1', field: 'trend' }], fields: { number: { value: '1', origin: 'demo-source' }, variants: { value: ['normal'], origin: 'demo-source' }, nameEn: { value: 'Synthetic Card', origin: 'demo-source' } } },
]; }
export async function testPackage(dir: string, options: { rows?: unknown[]; games?: Record<string, unknown[]>; version?: string; revocations?: unknown[]; format?: number; key?: string; keyFile?: string; ids?: unknown[] } = {}) {
  await mkdir(dir, { recursive: true });
  const games = options.games ?? { 'demo-game': options.rows ?? packageRows() }; const version = options.version ?? '20261020.1';
  const manifest = { format: options.format ?? 1, version, createdAt: '2026-10-20T00:00:00.000Z', dataCommit: 'synthetic-test', games: {} as Record<string, unknown>, fields: { 'demo-source': ['code', 'nameEn', 'nameDe', 'number', 'variants', 'keys'], 'demo-alt': ['code', 'nameEn', 'nameDe', 'number', 'variants', 'keys'] }, contentHash: '0'.repeat(64) };
  const ids: unknown[] = [];
  async function jsonl(name: string, rows: unknown[]) { await writeFile(join(dir, name), gzipSync(rows.map(r => JSON.stringify(r)).join('\n') + '\n')); }
  for (const [game, rows] of Object.entries(games)) {
    const entries = rows as PackageEntry[]; const file = `${game}.jsonl.gz`; await jsonl(file, rows);
    manifest.games[game] = { file, sets: entries.filter(e => e.kind === 'set').length, items: entries.filter(e => e.kind !== 'set').length, keyOnly: entries.filter(e => e.keyOnly).length };
    ids.push(...entries.map(e => ({ id: e.id, game, kind: e.kind, status: 'active' })));
  }
  await jsonl('ids.jsonl.gz', options.ids ?? ids); await jsonl('revocations.jsonl.gz', options.revocations ?? []);
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest)); await writeFile(join(dir, 'LICENSE-DATA.md'), 'Synthetic test license');
  const files = ['manifest.json', ...Object.keys(games).map(g => `${g}.jsonl.gz`), 'ids.jsonl.gz', 'revocations.jsonl.gz', 'LICENSE-DATA.md'];
  await writeFile(join(dir, 'index.json'), JSON.stringify({ version, files })); files.push('index.json');
  const sums = (await Promise.all(files.map(async f => `${createHash('sha256').update(await readFile(join(dir, f))).digest('hex')}  ${f}\n`))).join('');
  await writeFile(join(dir, 'SHA256SUMS'), sums); await writeFile(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), await readFile(options.keyFile ?? resolve('tests/fixtures/catalog-keys', `${options.key ?? 'test'}.key`))));
  return dir;
}
export async function resignTestPackage(dir: string) {
  const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')) as { files: string[] };
  const sums = (await Promise.all([...index.files, 'index.json'].map(async f => `${createHash('sha256').update(await readFile(join(dir, f))).digest('hex')}  ${f}\n`))).join('');
  await writeFile(join(dir, 'SHA256SUMS'), sums); await writeFile(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), await readFile(resolve('tests/fixtures/catalog-keys/test.key'))));
}
