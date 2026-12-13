import { eq } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { assertAdmin } from '../auth/admin';
import type { Db } from '../db/client';
import { addonState } from '../db/schema/addons';
import { runInTransaction } from '../db/tx';
import type { Scheduler } from '../jobs/scheduler';
import { getRuntime } from '../runtime';
import { fail } from '../collection/rules';
import type { AddonApi } from './public';
import { catalogGame, catalogItem, catalogSet } from '../db/schema/catalog';
import { instanceMeta } from '../db/schema/meta';
import { resolveCatalogIdSync } from '../catalog/ids';
import { addEntry, updateEntry, deleteEntry, listEntries, listFolders } from '../collection/commands';
import type { EntryFilter, EntryInput } from '../collection/types';
import { createOwnProduct } from '../collection/products';
import { validUrl } from '../collection/rules';
import { collectionValue } from '../pricing/value';
import { snapshotSeries } from '../pricing/snapshot';
import { addonRows, addonPricePoints } from './repo/data';
import { registeredAddons } from './registry';
import { addonPageSchema, type AddonPage } from './page-model';
export { registerAddonForTests } from './registry';
export { initializeAddons } from '../db/addon-migrate';
export function addonEnabled(db: Db, id: string): boolean {
  return db.select().from(addonState).where(eq(addonState.addonId, id)).get()?.enabled === true;
}
export async function setAddonEnabled(admin: UserContext, id: string, enabled: boolean): Promise<void> {
  const db = admin.db ?? getRuntime().db;
  runInTransaction(db, tx => {
    assertAdmin(tx, admin);
    if (!registeredAddons().some(a => a.addon.manifest.id === id) || typeof enabled !== 'boolean') fail('NOT_FOUND');
    tx.update(addonState).set({ enabled }).where(eq(addonState.addonId, id)).run();
  });
}
/** Alle Addons im Image mit Name, Beschreibung, Schalter und Seiten (Addons-Seite, Spec §8.6); ohne Daten der Konten. */
export function listAddons(db: Db) {
  return registeredAddons().map(({ addon: { manifest } }) => ({ id: manifest.id, name: manifest.name, description: manifest.description,
    enabled: addonEnabled(db, manifest.id), pages: manifest.pages.map(page => ({ path: page.path, name: page.name })) }));
}
export function addonPages(db: Db) {
  return registeredAddons().filter(({ addon }) => addonEnabled(db, addon.manifest.id)).flatMap(({ addon }) => addon.manifest.pages.map(page => ({ ...page, addonId: addon.manifest.id })));
}
export function registerAddonJobs(scheduler: Scheduler, db: Db): void {
  for (const { addon } of registeredAddons()) for (const job of addon.manifest.jobs) {
    const run = addon.jobs[job.id]; if (!run) throw new Error(`Addon-Job fehlt: ${job.id}`);
    scheduler.register({ id: `addon:${addon.manifest.id}:${job.id}`, cron: job.cron, scope: job.scope, catchUp: true,
      run: async context => {
        if (!addonEnabled(db, addon.manifest.id)) return;
        const base = { now: context.now, signal: context.signal };
        return context.user ? invokeAddon(addon.manifest.id, context.user, api => run({ ...base, api })) : run(base);
      },
    });
  }
}

// Core only: contexts and addon identities come from authenticated server dispatch.
// Spec Grading §4: keine neue Fläche im Addon-Vertrag; das Grading geht weder hinein noch heraus.
const withoutGrade = <T extends object>(row: T): T => Object.fromEntries(Object.entries(row).filter(([key]) => !['gradeCompany', 'gradeLabel', 'gradeCert'].includes(key))) as T;

export function createAddonApi(addonId: string, context: UserContext, isLive: () => boolean): AddonApi {
  const ctx = { userId: context.userId, role: context.role, db: context.db ?? getRuntime().db };
  const addon = registeredAddons().find(a => a.addon.manifest.id === addonId)?.addon; if (!addon) fail('NOT_FOUND');
  const db = ctx.db;
  const guard = () => { if (!isLive() || !db.select().from(addonState).where(eq(addonState.addonId, addonId)).get()?.enabled) fail('NOT_ELIGIBLE'); };
  guard();
  function bind<A extends unknown[], R>(fn: (ctx: UserContext, ...args: A) => R) { return (...args: A): R => { guard(); return fn(ctx, ...args); }; }
  const api: AddonApi = {
    rows(table) {
      guard();
      if (!addon.manifest.tables.some(t => t.name === table)) fail('NOT_FOUND');
      return {
        async list() { guard(); return addonRows(ctx, addonId, table, 'list'); },
        async insert(data) { guard(); return addonRows(ctx, addonId, table, 'insert', undefined, data)[0]; },
        async update(id, data) { guard(); return addonRows(ctx, addonId, table, 'update', id, data)[0] ?? null; },
        async delete(id) { guard(); addonRows(ctx, addonId, table, 'delete', id); },
      };
    },
    settings() {
      guard(); const value = db.select().from(instanceMeta).where(eq(instanceMeta.key, `addon:${addonId}:settings`)).get()?.value;
      return addon.manifest.settings.parse(value ? JSON.parse(value) : {});
    },
    async fetch(url, init) {
      const check = (value: string) => { guard(); const target = validUrl(value); if (!addon.manifest.hosts.includes(target.hostname) || target.port && target.port !== '443') fail('INVALID_URL'); return target; };
      let target = check(url);
      for (let hop = 0; ; hop++) {
        const response = await globalThis.fetch(target.toString(), { ...init, redirect: 'manual' });
        try { guard(); } catch (error) { await response.body?.cancel(); throw error; }
        if (![301, 302, 303, 307, 308].includes(response.status)) return response;
        const location = response.headers.get('location'); await response.body?.cancel();
        if (!location || hop === 3) fail('INVALID_URL');
        let next: URL;
        try { next = new URL(location, target); } catch { return fail('INVALID_URL'); }
        target = check(next.toString());
      }
    },
  };
  const allows = (p: typeof addon.manifest.permissions[number]) => addon.manifest.permissions.includes(p);
  if (allows('entries')) Object.assign(api, { listEntries: bind(async (scoped: UserContext, filter?: EntryFilter) => (await listEntries(scoped, filter)).map(withoutGrade)),
    addEntry: bind(async (scoped: UserContext, input: EntryInput, opts: { merge?: boolean } = {}) => {
      const result = await addEntry(scoped, withoutGrade(input) as EntryInput, { merge: opts.merge });
      return 'entry' in result ? { ...result, entry: withoutGrade(result.entry) } : { duplicateOf: withoutGrade(result.duplicateOf) };
    }),
    updateEntry: bind(async (scoped: UserContext, id: string, patch: Partial<EntryInput>) => withoutGrade(await updateEntry(scoped, id, withoutGrade(patch)))),
    deleteEntry: bind(deleteEntry), createOwnProduct: bind(createOwnProduct) });
  if (allows('folders')) api.listFolders = bind(listFolders);
  if (allows('values')) api.collectionValue = bind(collectionValue);
  if (allows('snapshots')) api.snapshotSeries = bind(snapshotSeries);
  if (allows('pricePoints')) api.pricePoints = async () => { guard(); return addonPricePoints(ctx); };
  if (allows('catalog')) {
    api.getItem = async id => { guard(); const resolved = resolveCatalogIdSync(db, id); if (!resolved) return null;
      const item = db.select().from(catalogItem).where(eq(catalogItem.id, resolved)).get();
      return item && db.select().from(catalogGame).where(eq(catalogGame.id, item.gameId)).get()?.enabled ? item : null; };
    api.getSet = async id => { guard(); const resolved = resolveCatalogIdSync(db, id, 'set'); if (!resolved) return null;
      const set = db.select().from(catalogSet).where(eq(catalogSet.id, resolved)).get();
      return set && db.select().from(catalogGame).where(eq(catalogGame.id, set.gameId)).get()?.enabled ? set : null; };
  }
  return Object.freeze(api);
}

async function invokeAddon<T>(addonId: string, ctx: UserContext, handler: (api: AddonApi) => Promise<T>): Promise<T> {
  let live = true;
  try { return await handler(createAddonApi(addonId, ctx, () => live)); }
  finally { live = false; }
}

// M5 renders the result; the addon receives neither caller context nor the factory. The API is locked once the handler
// returns (invokeAddon); the result must be the view model (Plan M5 C3), anything else is ADDON_PAGE_INVALID.
export async function runAddonPage(ctx: UserContext, addonId: string, path: string): Promise<AddonPage> {
  const addon = registeredAddons().find(a => a.addon.manifest.id === addonId)?.addon;
  const handler = addon?.pages?.[path];
  if (!addon?.manifest.pages.some(page => page.path === path) || !handler) fail('NOT_FOUND');
  const parsed = addonPageSchema.safeParse(await invokeAddon(addonId, ctx, handler));
  if (!parsed.success) fail('ADDON_PAGE_INVALID');
  return parsed.data;
}
