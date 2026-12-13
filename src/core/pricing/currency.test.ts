import { afterEach, expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { collectionDb } from '../../../tests/helpers/collection';
import { fullModule } from '../../../tests/contract/fixtures/ok-full';
import { addEntry, updateEntry } from '../collection/commands';
import { user } from '../db/schema/auth';
import { setSourceEnabled } from '../settings';
import { catalogGame } from '../db/schema/catalog';
import { accountCurrencies, availableCurrencies, currencyAdminRows, currencyChoices, setAccountCurrenciesSync } from './currency';
// Wie der Kontoweg (`updateAccountProfile`), ohne Land und Sprache.
const setAccountCurrenciesAsync = async (ctx: Parameters<typeof setAccountCurrenciesSync>[0], currencies: unknown) => setAccountCurrenciesSync(ctx, currencies);
const tmp = useTmpDir(); const cleanup = useCleanup(); afterEach(() => vi.restoreAllMocks());
// Testspiel mit USD-Quelle (TCGCSV, aus per Vorgabe).
async function setup() {
  const c = await collectionDb(tmp(), cleanup);
  const old = fullModule.manifest; cleanup(() => { fullModule.manifest = old; });
  fullModule.manifest = { ...old, sources: { ...old.sources, tcgcsv: { categoryId: 71, subTypes: { Normal: 'plain' } } } };
  return c;
}

test('currencies on offer: EUR always; USD only while TCGCSV is on and an enabled game has it', async () => {
  const { db, a } = await setup();
  expect(availableCurrencies(db)).toEqual(['EUR']); expect(currencyChoices(db)).toEqual([['EUR']]);
  await setSourceEnabled(a, 'tcgcsv', true);
  expect(availableCurrencies(db)).toEqual(['EUR', 'USD']); expect(currencyChoices(db)).toEqual([['EUR'], ['USD'], ['EUR', 'USD']]);
  fullModule.manifest = { ...fullModule.manifest, sources: Object.fromEntries(Object.entries(fullModule.manifest.sources).filter(([id]) => id !== 'tcgcsv')) };
  expect(availableCurrencies(db)).toEqual(['EUR']);
});

test('account currency: preset by country, only offered choices, the stored choice survives TCGCSV off but is not shown', async () => {
  const { db, a, b } = await setup();
  db.update(user).set({ country: 'US' }).run();
  expect(await accountCurrencies(a)).toEqual(['EUR']);
  await expect(setAccountCurrenciesAsync(a, ['USD'])).rejects.toMatchObject({ body: { code: 'INVALID_CURRENCY' } });
  await setSourceEnabled(a, 'tcgcsv', true);
  expect(await accountCurrencies(a)).toEqual(['USD']);
  await setAccountCurrenciesAsync(b, ['EUR', 'USD']); expect(await accountCurrencies(b)).toEqual(['EUR', 'USD']);
  for (const bad of [[], ['GBP'], ['EUR', 'EUR'], ['EUR', 'USD', 'EUR'], 'EUR']) await expect(setAccountCurrenciesAsync(b, bad as string[])).rejects.toMatchObject({ body: { code: 'INVALID_CURRENCY' } });
  await setSourceEnabled(a, 'tcgcsv', false);
  expect(await accountCurrencies(b)).toEqual(['EUR']);
  await setSourceEnabled(a, 'tcgcsv', true);
  expect(await accountCurrencies(b)).toEqual(['EUR', 'USD']);
});

test('write contract: purchase currency defaults to the main account currency; 10 EUR and 10 USD stay separate; switching does not convert', async () => {
  const { a, input } = await setup(); await setSourceEnabled(a, 'tcgcsv', true);
  const eur = await addEntry(a, { ...input, purchaseMinor: 1000 });
  expect('entry' in eur && eur.entry.purchaseCurrency).toBe('EUR');
  const usd = await addEntry(a, { ...input, purchaseMinor: 1000, purchaseCurrency: 'USD' });
  expect('entry' in usd && usd.entry).toMatchObject({ purchaseMinor: 1000, purchaseCurrency: 'USD' });
  expect(await addEntry(a, { ...input, purchaseMinor: 1000, purchaseCurrency: 'USD' })).toHaveProperty('duplicateOf');
  expect(await addEntry(a, { ...input, purchaseMinor: 1000 }, { merge: true })).toMatchObject({ entry: { quantity: 2, purchaseCurrency: 'EUR' } });
  await setAccountCurrenciesAsync(a, ['USD', 'EUR']);
  const next = await addEntry(a, { ...input, purchaseMinor: 700 });
  expect('entry' in next && next.entry.purchaseCurrency).toBe('USD');
  const id = 'entry' in eur ? eur.entry.id : '';
  expect(await updateEntry(a, id, { purchaseCurrency: 'USD' })).toMatchObject({ purchaseMinor: 1000, purchaseCurrency: 'USD' });
  await expect(addEntry(a, { ...input, purchaseCurrency: 'GBP' })).rejects.toMatchObject({ body: { code: 'INVALID_CURRENCY' } });
});

// Plan Preise T4.7 (Spec §7.7a, §7.7b): Verwaltung „Währungen“ nur mit Währungen, für die ein eingeschaltetes Spiel eine Preisquelle hat,
// je Währung die Spiele und die Herkunft; der Schalter bleibt der Quellen-Schalter.
test('admin currencies: only currencies with a price source for an enabled game, with games and origin; the switch is the source switch', async () => {
  const { db, a } = await setup();
  expect(currencyAdminRows(db)).toEqual([
    { currency: 'EUR', sources: [{ id: 'cardmarket', name: 'Cardmarket', enabled: true, defaultEnabled: true }], games: ['demo-game'] },
    { currency: 'USD', sources: [{ id: 'tcgcsv', name: 'TCGplayer', enabled: false, defaultEnabled: false }], games: ['demo-game'] },
  ]);
  await setSourceEnabled(a, 'tcgcsv', true);
  expect(currencyAdminRows(db)[1].sources[0].enabled).toBe(true);
  // Ohne eingeschaltetes Spiel keine Währung; die Einstellung der Quelle bleibt.
  db.update(catalogGame).set({ enabled: false }).run();
  expect(currencyAdminRows(db)).toEqual([]);
  db.update(catalogGame).set({ enabled: true }).run();
  expect(currencyAdminRows(db)[1].sources[0].enabled).toBe(true);
});
