import { lstat, readdir, realpath, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { versionSchema } from './package-format';

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
function unsafe(path: string): never { throw Object.assign(new Error(`${path}: Symlink oder nicht unter DATA_DIR/catalog/`), { code: 'PATH_UNSAFE' }); }

/**
 * Vor jedem `mkdir`, `rename` und `rm` unter `DATA_DIR/catalog/` (Plan M6 R1.2): `catalog`, `incoming`, `packages` und jeder
 * Versionsordner sind kein Symlink und liegen real genau unter `realpath(DATA_DIR)/catalog/`. Fehlende Ordner sind erlaubt;
 * sonst `PATH_UNSAFE`, bevor etwas geändert wird.
 */
export async function assertCatalogPaths(dataDir: string): Promise<void> {
  let root: string;
  try { root = join(await realpath(dataDir), 'catalog'); } catch (error) { if (missing(error)) return; throw error; }
  async function dir(path: string, real: string): Promise<boolean> {
    let info;
    try { info = await lstat(path); } catch (error) { if (missing(error)) return false; throw error; }
    if (info.isSymbolicLink() || await realpath(path) !== real) unsafe(path);
    return info.isDirectory();
  }
  const catalog = join(dataDir, 'catalog');
  if (!await dir(catalog, root)) return;
  await dir(join(catalog, 'incoming'), join(root, 'incoming'));
  if (!await dir(join(catalog, 'packages'), join(root, 'packages'))) return;
  for (const name of await readdir(join(catalog, 'packages'))) if (versionSchema.safeParse(name).success) await dir(join(catalog, 'packages', name), join(root, 'packages', name));
}

/** Löscht einen Ordner unter `DATA_DIR/catalog/`, nie aber das Image-Paket oder einen Ordner, der es enthält. */
export async function removeCatalogDir(path: string, imageDir: string): Promise<void> {
  let real: string;
  try { real = await realpath(path); } catch (error) { if (missing(error)) return; throw error; }
  const image = await realpath(imageDir).catch(() => resolve(imageDir));
  if (image === real || image.startsWith(real + sep)) return;
  await rm(path, { recursive: true, force: true });
}
