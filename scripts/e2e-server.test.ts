import { spawnSync } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir } from '../tests/helpers/tmp';

// Codeprüfung 02.11.2026 (medium): Scheitert die Testdaten-Erzeugung, bleibt keine kopierte Standalone-App im Temp-Ordner liegen.
const tmp = useTmpDir();
test('a failing data step leaves no copied app behind', async () => {
  const cwd = tmp(); const temp = join(cwd, 'tmp');
  await mkdir(join(cwd, '.next/standalone'), { recursive: true }); await mkdir(join(cwd, '.next/static'), { recursive: true });
  await mkdir(join(cwd, 'scripts'), { recursive: true }); await mkdir(temp);
  await writeFile(join(cwd, '.next/standalone/server.js'), '');
  await writeFile(join(cwd, 'scripts/e2e-data.sh'), 'exit 7\n');
  const { E2E_DATA_DIR: _data, ...env } = process.env; void _data;
  const run = spawnSync(process.execPath, [resolve('scripts/e2e-server.mjs')], { cwd, env: { ...env, TMPDIR: temp }, encoding: 'utf8' });
  expect(run.status).toBe(1);
  expect(await readdir(temp)).toEqual([]);
});
