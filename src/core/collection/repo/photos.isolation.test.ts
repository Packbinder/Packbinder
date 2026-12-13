import { eq } from 'drizzle-orm';
import { afterEach, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { collectionEntry, entryPhoto, photoRelease, photoRestore } from '../../db/schema/collection';
import * as repo from './photos';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Bilder B4: Fotos und ID-Abbildung nur im eigenen Konto (fremde Posten-IDs).
test('photo queries respect account scope', async () => {
  const { db, a, b, item } = await collectionDb(tmp(), cleanup);
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      const id = `photo-entry-${ctx.userId}`;
      db.insert(collectionEntry).values({ id, userId: ctx.userId, itemId: item.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', createdAt: 'now', updatedAt: 'now' }).run();
      db.insert(entryPhoto).values({ entryId: id, userId: ctx.userId, hash: 'h', bytes: 1, createdAt: 'now' }).run();
      db.insert(photoRestore).values({ userId: ctx.userId, oldEntryId: id, newEntryId: id, createdAt: 'now' }).run();
      db.insert(photoRelease).values({ id: `release-${ctx.userId}`, userId: ctx.userId, itemId: item.id, hash: 'h', file: 'shared/x/h.webp', createdAt: 'now' }).run();
      return [id];
    },
    rowsOf: async userId => [db.select().from(entryPhoto).where(eq(entryPhoto.userId, userId)).all(), db.select().from(photoRestore).where(eq(photoRestore.userId, userId)).all(), db.select().from(photoRelease).where(eq(photoRelease.userId, userId)).all()],
    read: { photoRow: async (ctx, id) => repo.photoRow(ctx, id) ?? null, photoRows: async (ctx, id) => repo.photoRows(ctx, [id]), allPhotoRows: async ctx => repo.photoRows(ctx),
      photoCount: async ctx => repo.photoCount(ctx), ownEntry: async (ctx, id) => repo.ownEntry(ctx, id), restoreMapping: async ctx => repo.restoreMapping(ctx),
      releaseSubject: async (ctx, id) => repo.releaseSubject(ctx, id) ?? null, ownReleases: async ctx => repo.ownReleases(ctx) },
    write: { upsertPhoto: async (ctx, id) => repo.upsertPhoto(ctx, id, { hash: 'x', bytes: 2, createdAt: 'later' }), removePhoto: async (ctx, id) => repo.removePhoto(ctx, id),
      addRestoreMapping: async (ctx, id) => repo.addRestoreMapping(ctx, [{ oldEntryId: 'other', newEntryId: id }]), removeRestoreMapping: async (ctx, id) => repo.removeRestoreMapping(ctx, [id]),
      removeAllMapping: async ctx => repo.removeRestoreMapping(ctx),
      upsertRelease: async (ctx, id) => repo.upsertRelease(ctx, { id, itemId: item.id, hash: 'x', file: 'shared/x/x.webp', createdAt: 'later' }) },
  });
});
