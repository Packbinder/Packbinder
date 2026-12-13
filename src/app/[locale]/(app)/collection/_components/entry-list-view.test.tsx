import { eq } from 'drizzle-orm';
import { NextIntlClientProvider } from 'next-intl';
import { isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import de from '../../../../../../messages/de.json';
import { collectionDb } from '../../../../../../tests/helpers/collection';
import { useCleanup as registerCleanup, useTmpDir as temporaryDirectories } from '../../../../../../tests/helpers/tmp';
import { PriceFooter } from '@/components/app/price-footer';
import { loadConfig } from '@/core/config';
import { insertEntry } from '@/core/collection/repo/store';
import { collectionEntry } from '@/core/db/schema/collection';
import { priceFetch, pricePoint } from '@/core/db/schema/pricing';
import { saveValueRules } from '@/core/pricing/value-rules';
import { setPriceProfileSync } from '@/core/pricing/visibility';
import * as runtime from '@/core/runtime';
import { requirePageUser } from '@/app/_lib/session';
import { EntryListView } from './entry-list-view';

vi.mock('@/app/_lib/session', () => ({ requirePageUser: vi.fn() }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => Object.assign((key: string) => key, { has: () => false }) }));
const tmp = temporaryDirectories(); const cleanup = registerCleanup();
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

test.each([['verkauft', false], ['', true]] as const)('discount setting labels active values but not sold archive histories: %s', async (archive, discounted) => {
  const d = await collectionDb(tmp(), cleanup);
  vi.mocked(requirePageUser).mockResolvedValue(d.a);
  vi.spyOn(runtime, 'getRuntime').mockReturnValue({ db: d.db, config: loadConfig({ DATA_DIR: tmp(), TZ: 'UTC' }) } as ReturnType<typeof runtime.getRuntime>);
  setPriceProfileSync(d.db, 'pro');
  await saveValueRules(d.a, { on: true, conditions: { NM: 80 }, languages: {} });
  insertEntry(d.a, d.input);
  const sold = insertEntry(d.a, { ...d.input, quantity: 2 });
  d.db.update(collectionEntry).set({ status: 'sold', statusAt: '2026-10-22', saleMinor: 700, saleCurrency: 'EUR' }).where(eq(collectionEntry.id, sold.id)).run();
  d.db.insert(priceFetch).values({ source: 'cardmarket', gameId: 'demo-game', day: '2026-10-22', attemptedAt: '2026-10-22T12:00:00Z', status: 'ok' }).run();
  d.db.insert(pricePoint).values({ source: 'cardmarket', externalId: '100', field: 'trend', currency: 'EUR', day: '2026-10-22', valueMinor: 500 }).run();
  const view = await EntryListView({ locale: 'de', kind: 'card', searchParams: Promise.resolve(archive ? { archiv: archive } : {}) });
  const footer = view.props.children.find((node: unknown) => isValidElement(node) && node.type === PriceFooter) as ReactElement<Parameters<typeof PriceFooter>[0]>;
  // Der Archivfall muss tatsächlich eine sichtbare Preisquelle aus dem unveränderten Verlauf haben.
  expect(footer.props.notes).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Cardmarket' })]));
  const html = renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">{footer}</NextIntlClientProvider>);
  expect(html.includes('nach Abschlag')).toBe(discounted);
});
