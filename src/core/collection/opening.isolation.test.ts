import { eq } from 'drizzle-orm';
import { test } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { expectIsolation } from '../../../tests/helpers/isolation';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionEntry } from '../db/schema/collection';
import { addEntry } from './commands';
import { addOpeningContent, distribute, openEntry, openingView, previewOpening, resetOpening } from './opening';
const tmp = useTmpDir(); const cleanup = useCleanup();

// Plan Öffnen O2: Öffnen, Inhalt, Verteilen, Vorschau und Zurücksetzen mit fremden IDs liefern, ändern und löschen nichts des anderen Kontos.
test('opening commands respect the caller and foreign entry IDs', async () => {
  const { db, a, b, input } = await collectionDb(tmp(), cleanup);
  const sealed = { itemId: 'sealed-item', language: 'en', condition: 'sealed' };
  await expectIsolation({ users: [a, b],
    seed: async ctx => {
      const box = await addEntry(ctx, { ...sealed, quantity: 2, purchaseMinor: 1000 }); if (!('entry' in box)) throw new Error('dup');
      const opened = await openEntry(ctx, box.entry.id, { quantity: 1, date: '2026-10-01' });
      const view = await addOpeningContent(ctx, opened.id, [{ ...input, quantity: 2 }]);
      return [box.entry.id, opened.id, ...view.content.map(r => r.id)];
    },
    rowsOf: async id => db.select().from(collectionEntry).where(eq(collectionEntry.userId, id)).all(),
    read: {
      openingView: async (ctx, id) => openingView(ctx, id),
      previewOpening: async (ctx, id) => previewOpening(ctx, id, [input]),
      previewOpen: async (ctx, id) => previewOpening(ctx, id, [input], { quantity: 1, date: '2026-10-01' }),
    },
    write: {
      openEntry: async (ctx, id) => openEntry(ctx, id, { quantity: 1, date: '2026-10-01' }),
      addOpeningContent: async (ctx, id) => addOpeningContent(ctx, id, [input]),
      distribute: async (ctx, id) => distribute(ctx, id),
      resetRemove: async (ctx, id) => resetOpening(ctx, id, 'remove'),
      resetDetach: async (ctx, id) => resetOpening(ctx, id, 'detach'),
    },
  });
});
