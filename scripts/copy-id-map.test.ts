import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir } from '../tests/helpers/tmp';
import { copyIdMap, privateIdMapHash } from './copy-id-map.mjs';
import { gzipSync } from 'node:zlib';
const tmp = useTmpDir();
test('private standalone validation rejects a missing or synthetic map', async () => {
  const file = join(tmp(), 'id-map.gz');
  await expect(privateIdMapHash(file)).rejects.toMatchObject({ code: 'ENOENT' });
  writeFileSync(file, gzipSync('{"card":"synthetic-1","cm":900001}\n'));
  await expect(privateIdMapHash(file)).rejects.toThrow('Private PKMN-Zuordnung');
});
test('private map is copied; missing public map removes a stale build copy', async () => {
  const dir = tmp(); const source = join(dir, 'private.gz'); const target = join(dir, 'out/map.gz');
  mkdirSync(join(dir, 'out')); writeFileSync(source, 'synthetic');
  await expect(copyIdMap(source, join(dir, 'absent-dir/map.gz'))).rejects.toMatchObject({ code: 'ENOENT' });
  await copyIdMap(source, target); expect(readFileSync(target, 'utf8')).toBe('synthetic');
  await expect(copyIdMap(join(dir, 'absent.gz'), target)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(readFileSync(target, 'utf8')).toBe('synthetic');
  await copyIdMap(join(dir, 'absent.gz'), target, { publicMirror: true });
  await expect(import('node:fs/promises').then(fs => fs.stat(target))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('private build fails without its real map; only MIRROR_SOURCE permits its absence', async () => {
  const { execFileSync } = await import('node:child_process');
  const { resolve } = await import('node:path');
  const dir = tmp(); const script = resolve('scripts/copy-id-map.mjs');
  expect(() => execFileSync(process.execPath, [script], { cwd: dir, stdio: 'pipe' })).toThrow();
  writeFileSync(join(dir, 'MIRROR_SOURCE'), 'synthetic mirror');
  expect(() => execFileSync(process.execPath, [script], { cwd: dir, stdio: 'pipe' })).not.toThrow();
});

test('build command keeps private runtime map but removes the traced source duplicate', async () => {
  const { execFileSync } = await import('node:child_process');
  const { existsSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const dir = tmp();
  const source = join(dir, 'modules/importers/pkmn-studio/id-map.jsonl.gz');
  const traced = join(dir, '.next/standalone/modules/importers/pkmn-studio/id-map.jsonl.gz');
  const target = join(dir, '.next/standalone/dist/import/id-map.jsonl.gz');
  for (const path of [source, traced, target]) mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(source, 'synthetic'); writeFileSync(traced, 'synthetic');
  execFileSync(process.execPath, [resolve('scripts/copy-id-map.mjs')], { cwd: dir });
  expect(readFileSync(target, 'utf8')).toBe('synthetic');
  expect(existsSync(traced)).toBe(false);
  expect(existsSync(source)).toBe(true);
});
