import { eq } from 'drizzle-orm';
import { afterEach, test, vi } from 'vitest';
import { collectionDb } from '../../../../tests/helpers/collection';
import { expectIsolation } from '../../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { catalogItem, catalogSet } from '../../db/schema/catalog';
import { collectionEntry, collectionFolder, ownProduct } from '../../db/schema/collection';
import { entryProductLinks } from '../../pricing/link';
import { createFolder } from '../commands';
import { createOwnProduct } from '../products';
import { insertEntry } from './store';
import { entryCounts, entrySets, listEntryRows, salesSummary, monthSales, newEntriesInMonth, searchCatalogAndOwn, searchOwnEntries, orderedSummary } from './list';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());
const now = new Date('2026-10-22T12:00:00Z');

test('list, archive, counts, sales, links and search only see the caller’s entries, folders and private products', async () => {
  const d = await collectionDb(tmp(), cleanup); const { db, a, b, input } = d;
  // Ein Set, in dem nur B besitzt: der Set-Filter und seine Auswahl dürfen es für A nie zeigen.
  db.insert(catalogSet).values({ ...d.set, id: 'set-b-only', code: 'BONLY', slug: 'demo-game/BONLY' }).run();
  db.insert(catalogItem).values({ ...d.item, id: 'card-b-only', setId: 'set-b-only', number: '1', numberKey: '1', slug: 'b-only-1' }).run();
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      const folder = await createFolder(ctx, `Synthetic ${ctx.userId}`);
      const own = await createOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name: `Demo ${ctx.userId}`, category: 'booster', languages: ['en'] });
      const card = insertEntry(ctx, { ...input, folderId: folder.id, purchaseMinor: 100 });
      const sealed = insertEntry(ctx, { ownProductId: own.ownProduct.id, quantity: 1, language: 'en', condition: 'sealed', folderId: folder.id });
      // Ein Verkauf (Spec Verkaufen §2): Archiv „verkauft“ und Kachel sehen nur eigene.
      const sold = insertEntry(ctx, { ...input, condition: 'EX', purchaseMinor: 100, status: 'sold', statusAt: '2026-10-01', saleMinor: 300, saleCurrency: 'EUR' });
      // Bestellt (Spec Bestellt §2): Ansicht und Kachel sehen nur eigene.
      const ordered = insertEntry(ctx, { ...input, condition: 'GD', purchaseMinor: 100, status: 'ordered', statusAt: '2026-10-01' });
      // Gegradet (Spec Grading §3): der Filter sieht nur eigene.
      const graded = insertEntry(ctx, { ...input, gradeCompany: 'PSA', gradeLabel: '10' });
      const only = ctx.userId === b.userId ? [insertEntry(ctx, { ...input, itemId: 'card-b-only' }).id] : [];
      return [folder.id, own.ownProduct.id, card.id, sealed.id, sold.id, ordered.id, graded.id, ...only];
    },
    rowsOf: async userId => [
      ...db.select().from(collectionEntry).where(eq(collectionEntry.userId, userId)).all(),
      ...db.select().from(collectionFolder).where(eq(collectionFolder.userId, userId)).all(),
      ...db.select().from(ownProduct).where(eq(ownProduct.userId, userId)).all(),
    ],
    read: {
      listCards: async ctx => listEntryRows(ctx, { kind: 'card' }, { now }),
      listSealed: async ctx => listEntryRows(ctx, { kind: 'sealed' }, { now }),
      listGraded: async ctx => listEntryRows(ctx, { kind: 'card', graded: true }, { now }),
      listForeignFolder: async (ctx, id) => listEntryRows(ctx, { kind: 'card', folderId: id }, { now }),
      listInSet: async ctx => listEntryRows(ctx, { kind: 'card', setId: d.set.id }, { now }),
      entrySets: async ctx => entrySets(ctx, { kind: 'card' }),
      listInForeignSet: async ctx => listEntryRows(ctx, { kind: 'card', setId: 'set-b-only' }, { now }),
      entryCounts: async ctx => entryCounts(ctx),
      listOrdered: async ctx => listEntryRows(ctx, { kind: 'card', archive: true, archiveStatus: 'ordered' }, { now }),
      orderedSummary: async ctx => orderedSummary(ctx),
      listSold: async ctx => listEntryRows(ctx, { kind: 'card', archive: true, archiveStatus: 'sold' }, { now }),
      salesSummary: async ctx => salesSummary(ctx, { today: '2026-11-01' }),
      monthSales: async ctx => monthSales(ctx, '2026-11'),
      newEntriesInMonth: async ctx => newEntriesInMonth(ctx, '2026-11', 'Europe/Berlin'),
      entryProductLinks: async (ctx, id) => entryProductLinks(ctx, [id]),
      searchCatalogAndOwn: async ctx => searchCatalogAndOwn(ctx, { gameId: 'demo-game', query: 'demo', kind: 'sealed' }),
      searchOwnEntries: async ctx => searchOwnEntries(ctx, 'demo'),
      searchOwnEntriesForeignId: async (ctx, id) => searchOwnEntries(ctx, id),
    },
  });
});
