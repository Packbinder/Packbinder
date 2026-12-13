import { expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import { addEntry } from '../collection/commands';
import { entryProductLinks } from './link';
import { setSourceEnabled } from '../settings';
import * as sources from '../modules/sources';
import { demoSources } from '../../../tests/helpers/demo-sources';
import { catalogLink } from '../db/schema/collection';
const tmp = useTmpDir(); const cleanup = useCleanup();
test('fake source receives only the current account entry and learned path, without fetching', async () => {
  const { db, a, b, input, item } = await collectionDb(tmp(), cleanup); const result = await addEntry(a, input); if (!('entry' in result)) throw Error('missing entry');
  db.insert(catalogLink).values({ itemId: item.id, source: 'demo-source', path: '/shop/synthetic', learnedAt: 'now' }).run();
  vi.spyOn(sources, 'sourceModules').mockReturnValue([{ ...demoSources[0], productLink: args => `https://example.test${args.path ?? '/search'}?country=${args.country}&language=${args.language}&condition=${args.minCondition}` }]);
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw Error('URL must never be fetched'); }); cleanup(() => vi.restoreAllMocks());
  expect(await entryProductLinks(a, [result.entry.id], 'demo-source')).toEqual({ [result.entry.id]: 'https://example.test/shop/synthetic?country=DE&language=en&condition=NM' });
  // Fremde Posten fehlen im Ergebnis.
  expect(await entryProductLinks(b, [result.entry.id], 'demo-source')).toEqual({}); expect(fetchSpy).not.toHaveBeenCalled();
});

// #25: Mit ausgeschalteter Quelle gibt es keinen Angebots-Link, auch nicht im Stapel für die Liste.
test('a switched-off source gives no product link', async () => {
  const { a, input } = await collectionDb(tmp(), cleanup); const result = await addEntry(a, input); if (!('entry' in result)) throw Error('missing entry');
  vi.spyOn(sources, 'sourceModules').mockReturnValue([{ ...demoSources[0], productLink: () => 'https://example.test/search' }]); cleanup(() => vi.restoreAllMocks());
  expect(await entryProductLinks(a, [result.entry.id])).toEqual({ [result.entry.id]: 'https://example.test/search' });
  await setSourceEnabled(a, demoSources[0].id, false);
  expect(await entryProductLinks(a, [result.entry.id])).toEqual({ [result.entry.id]: null });
});
