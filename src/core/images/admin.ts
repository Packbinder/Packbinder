import { assertAdmin } from '../auth/admin';
import type { UserContext } from '../auth/types';
import { getRuntime } from '../runtime';
import { catalogImageBytes, removeCatalogImages } from './catalog';
import { imageSourceEnabled, imageSources, imagesEnabled } from './settings';
import { freeBytes } from './store';

/** Verwaltung → Instanz → Bilder (Spec Bilder B2): Schalter, Quellen, Größe der Kopien und Freiplatz. */
export async function imageAdminState(admin: UserContext) {
  const { db, config } = getRuntime(); assertAdmin(db, admin);
  const free = await freeBytes(config.dataDir).catch(() => 0);
  return {
    enabled: imagesEnabled(db), bytes: await catalogImageBytes(), maxMb: config.imageCacheMaxMb,
    sources: imageSources().map(s => ({ id: s.id, attribution: s.attribution, notice: s.notice ?? null, enabled: imageSourceEnabled(db, s.id) })),
    lowSpace: free < config.imageMinFreeMb * 1024 * 1024 ? { freeBytes: free, minFreeMb: config.imageMinFreeMb } : null,
  };
}
/** „Bilder löschen“: nur die Kopien unter `images/catalog/`; eigene und freigegebene Fotos bleiben. */
export async function deleteCatalogImages(admin: UserContext): Promise<void> {
  assertAdmin(getRuntime().db, admin); await removeCatalogImages();
}
