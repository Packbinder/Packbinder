import { createHash } from 'node:crypto';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { TINY_WEBP } from '../../../tests/helpers/image-server';
import { publishImage, readImage, removeImage, writeImage } from './store';

// Codeprüfung 02.11.2026 (medium): Temp-Dateien fallen auch nach Schreibfehlern weg; ein zwischen `lstat` und `open` entferntes Bild
// ist ein Fehlen, kein Fehler. `open` ist ersetzbar, damit die Tests den Fehler genau an dieser Stelle auslösen.
const hooks = vi.hoisted(() => ({ beforeOpen: null as null | ((path: string) => Promise<void>), failSync: false }));
vi.mock('node:fs/promises', async original => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, open: async (...args: Parameters<typeof fs.open>) => {
    await hooks.beforeOpen?.(String(args[0]));
    const file = await fs.open(...args);
    if (hooks.failSync) file.sync = async () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
    return file;
  } };
});
const tmp = useTmpDir();
afterEach(() => { hooks.beforeOpen = null; hooks.failSync = false; });

test('a failed write leaves no temporary file behind', async () => {
  const dir = tmp(); await mkdir(join(dir, 'images'), { recursive: true });
  hooks.failSync = true;
  await expect(writeImage(dir, 'catalog/x/aa/one.webp', TINY_WEBP)).rejects.toThrow('no space');
  await expect(publishImage(dir, 'user/u/two.webp', TINY_WEBP, createHash('sha256').update(TINY_WEBP).digest('hex'))).rejects.toThrow('no space');
  expect((await readdir(join(dir, 'images'), { recursive: true, withFileTypes: true })).filter(e => e.isFile()).map(e => e.name)).toEqual([]);
});

test('an image removed between lstat and open is a miss, not an error', async () => {
  const dir = tmp(); await writeImage(dir, 'catalog/x/aa/gone.webp', TINY_WEBP);
  hooks.beforeOpen = async path => { if (path.endsWith('gone.webp')) await removeImage(dir, 'catalog/x/aa/gone.webp'); };
  expect(await readImage(dir, 'catalog/x/aa/gone.webp')).toBeNull();
});
