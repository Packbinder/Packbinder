import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createGzip } from 'node:zlib';
import { once } from 'node:events';
import { createHash, sign } from 'node:crypto';
import { finished } from 'node:stream/promises';
import { expect, test } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { testKeys } from '../../../tests/helpers/catalog-package';
import { catalogServer } from '../../../tests/helpers/catalog-server';
import { scaled } from '../../../tests/helpers/time';
import { downloadPackage } from './package-download';
import { downloadedPackagesDir } from './package-import';
const tmp = useTmpDir(); const cleanup = useCleanup();
function sample(phase: string) { process.stdout.write(JSON.stringify({ phase, ...process.memoryUsage(), maxRSS: process.resourceUsage().maxRSS }) + '\n'); }

// Synthetisches Paket, zeilenweise gestreamt geschrieben, damit der Aufbau die Messung nicht verfälscht.
async function writeLines(file: string, rows: () => Generator<unknown>) {
  const gzip = createGzip(); const out = gzip.pipe(createWriteStream(file));
  for (const row of rows()) if (!gzip.write(JSON.stringify(row) + '\n')) await once(gzip, 'drain');
  gzip.end(); await finished(out);
}
const SETS = 1000; const PER_SET = 135;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const id = (n: number) => { let out = ''; for (let v = n; out.length < 22; v = Math.floor(v / 32)) out = CROCKFORD[v % 32] + out; return `01K8${out}`; };
function* entries() {
  for (let s = 0; s < SETS; s++) yield { id: id(s), kind: 'set', keyOnly: false, keys: [{ source: 'demo-source', externalId: `set-${s}`, status: 'active' }], priceKeys: [], fields: { code: { value: `S${s}`, origin: 'demo-source' }, nameEn: { value: `Synthetic set ${s}`, origin: 'demo-source' } } };
  for (let s = 0; s < SETS; s++) for (let c = 0; c < PER_SET; c++) {
    const n = SETS + s * PER_SET + c;
    yield { id: id(n), kind: 'card', setId: id(s), numberKey: String(c + 1), variants: ['normal', 'holo'], keyOnly: false, keys: [{ source: 'demo-source', externalId: `card-${s}-${c}`, status: 'active' }], priceKeys: [{ variant: 'normal', source: 'demo-source', externalId: `card-${s}-${c}`, field: 'trend' }], fields: { number: { value: String(c + 1), origin: 'demo-source' }, variants: { value: ['normal', 'holo'], origin: 'demo-source' }, nameEn: { value: `Synthetic card ${s}-${c} with a longer English name`, origin: 'demo-source' }, nameDe: { value: `Synthetische Karte ${s}-${c} mit längerem deutschem Namen`, origin: 'demo-source' } } };
  }
}
function* ids() { for (const e of entries()) yield { id: e.id, game: 'demo-game', kind: e.kind, status: 'active' }; }

// Nur über test:memory, eigener Prozess mit festem V8-Heap von 384 MiB (Instanz-Grenze; RSS-Grenze 1 GiB).
test('a package with 135000 cards downloads and verifies over the local server below the instance limits', async () => {
  const root = tmp(); const version = '20261031.1'; const dir = join(root, version); await mkdir(dir);
  await writeLines(join(dir, 'demo-game.jsonl.gz'), entries); await writeLines(join(dir, 'ids.jsonl.gz'), ids); await writeLines(join(dir, 'revocations.jsonl.gz'), function* () { /* keine */ });
  await writeFile(join(dir, 'LICENSE-DATA.md'), 'Synthetic test license');
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({ format: 1, version, createdAt: '2026-10-31T00:00:00.000Z', dataCommit: 'synthetic-memory', games: { 'demo-game': { file: 'demo-game.jsonl.gz', sets: SETS, items: SETS * PER_SET, keyOnly: 0 } }, fields: { 'demo-source': ['code', 'nameEn', 'nameDe', 'number', 'variants', 'keys'] }, contentHash: '0'.repeat(64) }));
  const files = ['manifest.json', 'demo-game.jsonl.gz', 'ids.jsonl.gz', 'revocations.jsonl.gz', 'LICENSE-DATA.md'];
  await writeFile(join(dir, 'index.json'), JSON.stringify({ version, files })); files.push('index.json');
  const sums = (await Promise.all(files.map(async f => `${createHash('sha256').update(await readFile(join(dir, f))).digest('hex')}  ${f}\n`))).join('');
  await writeFile(join(dir, 'SHA256SUMS'), sums); await writeFile(join(dir, 'SHA256SUMS.sig'), sign(null, Buffer.from(sums), await readFile(join(testKeys, '../test.key'))));
  await writeFile(join(root, 'latest.json'), JSON.stringify({ format: 1, version }));
  const server = await catalogServer(root, cleanup); const dataDir = tmp();
  sample('start');
  const result = await downloadPackage({ url: server.url, dataDir, imageDir: join(tmp(), 'package'), keysDir: testKeys, appVersion: 'memory', signal: new AbortController().signal });
  sample('downloaded');
  expect(result).toEqual({ status: 'downloaded', version });
  expect((await readdir(join(downloadedPackagesDir(dataDir), version))).sort()).toEqual([...files, 'SHA256SUMS', 'SHA256SUMS.sig'].sort());
  const { size } = await stat(join(dir, 'demo-game.jsonl.gz'));
  process.stdout.write(JSON.stringify({ phase: 'package', cards: SETS * PER_SET, gameFileBytes: size }) + '\n');
  expect(process.memoryUsage().heapUsed).toBeLessThan(384 * 1024 * 1024);
  expect(process.resourceUsage().maxRSS).toBeLessThan(1_048_576);
}, scaled(600_000));
