import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { instanceMeta } from '../db/schema/meta';
import { runInTransaction } from '../db/tx';
import { assertAdmin } from '../auth/admin';
import type { UserContext } from '../auth/types';
import { currentRuntime, getRuntime } from '../runtime';
import type { Config } from '../config';
import { sourceModules } from '../modules/sources';
import type { ImageSource } from '../modules/source-module';
import { fail } from '../collection/rules';

// Spec Bilder B2: Bilder je Instanz (Standard aus, ADR 0001 PL 3.11) und je Quelle (Standard an, sobald Bilder an sind).
const KEY = 'images:enabled';
const sourceKey = (id: string) => `images:source:${id}:enabled`;
function read(db: Db, key: string): string | undefined { return db.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value; }
function write(tx: Db, key: string, value: string) {
  tx.insert(instanceMeta).values({ key, value }).onConflictDoUpdate({ target: instanceMeta.key, set: { value } }).run();
}

export type RegisteredImageSource = ImageSource & { id: string };
/** Kennung des neutralen Bildspiegels (Spec Bilder B1d (3)); keine Quelle, darum ohne Modul und ohne Wissen über seine Herkunft. */
export const MIRROR_ID = 'image-mirror';
/** Der Bildspiegel als Bildquelle, nur mit URL und Token aus der Konfiguration. */
export function mirrorSource(mirror: Config['imageMirror']): RegisteredImageSource | null {
  if (!mirror) return null;
  return { id: MIRROR_ID, attribution: { de: 'Bilder: Bildspiegel', en: 'Images: image mirror' }, hosts: [new URL(mirror.url).hostname], minIntervalMs: 200,
    url: (ref, size) => /^[A-Za-z0-9_-]{1,64}$/.test(ref) ? `${mirror.url}${ref}/${size}.webp` : null };
}
/** Alle Bildquellen der registrierten Quellen-Module, dazu der Spiegel, wenn konfiguriert; der Kern kennt keine beim Namen (B1c). */
export function imageSources(config: Pick<Config, 'imageMirror'> | null = currentRuntime()?.config ?? null): RegisteredImageSource[] {
  const mirror = mirrorSource(config?.imageMirror ?? null);
  return [...sourceModules().flatMap(s => s.images ? [{ ...s.images, id: s.id }] : []), ...(mirror ? [mirror] : [])];
}
export function imagesEnabled(db: Db): boolean { return read(db, KEY) === 'true'; }
export function imageSourceEnabled(db: Db, id: string): boolean { return read(db, sourceKey(id)) !== 'false'; }

/** Innerhalb einer laufenden synchronen Admin-Transaktion (Ersteinrichtung). */
export function setImagesEnabledSync(tx: Db, enabled: boolean): void {
  if (typeof enabled !== 'boolean') fail('BAD_REQUEST');
  write(tx, KEY, String(enabled));
}
export async function setImagesEnabled(admin: UserContext, enabled: boolean): Promise<void> {
  const db = admin.db ?? getRuntime().db;
  runInTransaction(db, tx => { assertAdmin(tx, admin); setImagesEnabledSync(tx, enabled); });
}
export async function setImageSourceEnabled(admin: UserContext, id: string, enabled: boolean): Promise<void> {
  const db = admin.db ?? getRuntime().db;
  runInTransaction(db, tx => {
    assertAdmin(tx, admin);
    if (!imageSources().some(s => s.id === id) || typeof enabled !== 'boolean') fail('NOT_FOUND');
    write(tx, sourceKey(id), String(enabled));
  });
}
