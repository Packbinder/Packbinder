import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { readPkmnExport } from './export';
import { planPkmnImport, type CatalogLookup, type SetLookup } from './plan';
import { manifest as pokemon } from '../../games/pokemon/manifest';
import type { IdMap } from './id-map';

// Ausschließlich erfundene Exporte, IDs und Namen (Plan Umzug, Global Constraints).
const ids: IdMap = {
  cards: new Map([['zz1-1', 900001], ['zz1-2', 900002], ['zz1-3', 900003], ['zz1-4', 900004], ['zz1-5', 900005], ['zz1-6', 900006], ['zz1-10', 900010], ['zz1-11', 900011], ['zz1-12', 900012], ['zz1-13', 900013], ['cel25c-2_A', 900014], ['cel25-15A1', 900015], ['cel25-2', 900016]]),
  products: new Map([[501, { cm: 800001, lang: 'EN' }], [502, { cm: 800002, lang: 'DE' }]]),
  // Nachtrag Abgleich §1: Set und Nummer aller PKMN-Katalogkarten, gelernte Sets nur für zz1.
  prints: new Map([['zz1-10', { set: 'zz1', number: '4' }], ['zz1-7', { set: 'zz1', number: '7' }], ['zz1-8', { set: 'zz1', number: '8' }],
    ['zz1-9', { set: 'zz1', number: '99' }], ['zz2-1', { set: 'zz2', number: '1' }], ['zz1-TG3', { set: 'zz1', number: 'TG03' }],
    ['zz3-1', { set: 'zz3', number: '1' }], ['zz3-2', { set: 'zz3', number: '2' }], ['zz3-3', { set: 'zz3', number: '3' }],
    ['zz1-11', { set: 'zz1', number: '7' }], ['zz1-12', { set: 'zz1', number: '62' }], ['zz1-13', { set: 'zz1', number: '9' }],
    ['cel25c-2_A', { set: 'cel25c', number: '2' }], ['cel25-15A1', { set: 'cel25', number: '15A1' }], ['cel25-2', { set: 'cel25', number: '2' }]]),
  // zz3 verteilt sich auf zwei Packbinder-Sets (Hauptset und Unterset), Entscheid Orchestrator 29.10.2026.
  sets: new Map([['zz1', ['pb-set-1']], ['zz3', ['pb-set-3', 'pb-set-3g']], ['cel25', ['pb-cel']], ['cel25c', ['pb-cel']]]),
};
const catalog: Record<string, { id: string; number?: string | null; variants: string[] | null; languages: string[] | null }[]> = {
  'card:900001': [{ id: 'item-a', variants: ['normal', 'holo', 'reverse', 'firstEdition'], languages: null }],
  'card:900002': [{ id: 'item-b', variants: ['holo'], languages: null }],
  'card:900003': [{ id: 'item-c1', variants: ['normal'], languages: null }, { id: 'item-c2', variants: ['normal'], languages: null }],
  'card:900005': [{ id: 'item-d', variants: ['normal', 'holo', 'reverse'], languages: null }],
  'card:900006': [{ id: 'item-e', variants: ['reverse'], languages: null }],
  'sealed:800001': [{ id: 'sealed-a', variants: null, languages: null }],
  // TCG-17: Cardmarket-ID der PKMN-Karte trifft eine Katalogkarte mit anderer Nummer (wie `me4-62` → Evolving Skies 212).
  'card:900011': [{ id: 'item-foreign', number: '212', variants: ['normal', 'holo'], languages: null }],
  'card:900012': [{ id: 'item-foreign', number: '212', variants: ['normal', 'holo'], languages: null }],
  // Classic Collection: Katalog `CC001`, pokemontcg.io die Nummer der Originalkarte; im gelernten Set gibt es eine andere 2.
  'card:900014': [{ id: 'item-cc1', number: 'CC001', variants: ['holo'], languages: null }],
  'card:900015': [{ id: 'item-cc3', number: 'CC003', variants: ['holo'], languages: null }],
  'card:900016': [{ id: 'item-cc1', number: 'CC001', variants: ['holo'], languages: null }],
  'card:900013': [{ id: 'item-foreign', number: '212', variants: ['normal'], languages: null }, { id: 'item-n9', number: '009', variants: ['normal'], languages: null }],
};
const lookup: CatalogLookup = ({ kind, externalId }) => catalog[`${kind}:${externalId}`] ?? [];
// Karten eines Packbinder-Sets (aktiv, nach Alias-Auflösung); TCGdex schreibt führende Nullen.
const inSet: Record<string, { id: string; number: string | null; variants: string[] | null; languages: string[] | null }[]> = {
  'pb-set-1': [{ id: 'item-n4', number: '004', variants: ['normal'], languages: null }, { id: 'item-n7', number: '007', variants: ['normal', 'holo'], languages: null },
    { id: 'item-n8a', number: '8', variants: ['normal'], languages: null }, { id: 'item-n8b', number: '008', variants: ['normal'], languages: null },
    { id: 'item-tg3', number: 'TG3', variants: ['holo'], languages: null }],
  'pb-set-3': [{ id: 'item-m1', number: '001', variants: ['normal'], languages: null }, { id: 'item-m2', number: '2', variants: ['normal'], languages: null }],
  'pb-set-3g': [{ id: 'item-g2', number: '002', variants: ['normal'], languages: null }],
  'pb-cel': [{ id: 'item-cel2', number: '2', variants: ['holo'], languages: null }],
};
const cardsInSet: SetLookup = ({ setId }) => inSet[setId] ?? [];
let next = 1;
const card = (over: Record<string, unknown> = {}) => ({ id: next++, name: 'Testkarte', set_name: 'Testset', set_number: '1/99', tcg_card_id: 'zz1-1',
  condition: 'NM', variant: 'normal', language: 'DE', purchase_price: 1.5, purchase_date: '2025-03-04', source_product_id: null, status: 'active',
  notes: null, game: 'pokemon', quantity: 1, edition: null, portfolio_id: 1, grade_company: null, grade_value: null, manual_value: null,
  created_at: '2025-03-04T10:00:00.000Z', sold_price: null, sold_date: null, sold_platform: null, ...over });
const product = (over: Record<string, unknown> = {}) => ({ id: next++, name: 'Testprodukt', type: 'Display', purchase_price: 100, purchase_date: '2025-01-02',
  quantity: 1, catalog_product_id: 501, shipping_cost: null, condition: 'sealed', status: 'active', language: 'DE', notes: null, game: 'pokemon',
  portfolio_id: 1, ean: null, sku: null, ...over });
const doc = (cards: unknown[], products: unknown[], extra: Record<string, unknown[]> = {}, abgeschnitten = false) => ({
  kopf: { format: 'pkmn.studio-datenexport/1', erstellt: '2026-10-26T00:00:00.000Z', abgeschnitten, tabellen: {} },
  konto: { id: 'konto-1' },
  daten: { portfolios: [{ id: 1, name: 'Hauptordner' }, { id: 2, name: 'Zweiter' }], cards, products, ...extra },
});
const plan = (cards: unknown[], products: unknown[] = [], extra: Record<string, unknown[]> = {}) =>
  planPkmnImport(readPkmnExport(Buffer.from(JSON.stringify(doc(cards, products, extra)))), ids, lookup, { cardsInSet });

describe('Plan aus einem PKMN-Export (Spec Umzug §2.2)', () => {
  test('Karte: Katalog über Cardmarket-ID, Zustand, Sprache, Kaufpreis je Stück, Datum, Ordner', () => {
    const result = plan([card({ quantity: 3, condition: 'M', portfolio_id: 2 })]);
    expect(result.plan.entries).toEqual([{ itemId: 'item-a', ownProductRef: null, quantity: 3, language: 'de', variant: 'normal', condition: 'MT',
      purchaseMinor: 150, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04', folderRef: '2', note: '' }]);
    expect(result.plan.folders).toEqual([{ ref: '1', name: 'Hauptordner' }, { ref: '2', name: 'Zweiter' }]);
  });
  test('Varianten: holo, reverse_holo, Erstauflage, Promo und Shadowless mit Notiz', () => {
    const { entries } = plan([card({ variant: 'holo' }), card({ variant: 'reverse_holo' }), card({ variant: 'holo', edition: '1st_edition' }),
      card({ variant: 'promo' }), card({ variant: 'holo', edition: 'shadowless' }), card({ variant: null })]).plan;
    expect(entries.map(e => [e.variant, e.note])).toEqual([['holo', ''], ['reverse', ''], ['firstEdition', ''], ['normal', 'Promo (PKMN Studio)'],
      ['normal', 'Shadowless (PKMN Studio)'], ['normal', '']]);
  });
  test('Shadowless wird normal (Spec §2.2); erlaubt das Objekt nur Holo, gilt die Varianten-Regel (Spec Öffnen §4)', () => {
    const result = plan([card({ tcg_card_id: 'zz1-2', variant: 'holo', edition: 'shadowless' })]);
    expect(result.plan.entries.map(e => [e.variant, e.note])).toEqual([['holo', 'Shadowless (PKMN Studio) · Variante normal → holo (PKMN Studio)']]);
    expect(result.plan.pending).toEqual([]);
  });
  test('Varianten-Regel (Spec Öffnen §4): passt normal/holo nicht, erlaubt die Karte aber genau eine davon, wird diese mit Notiz genommen', () => {
    const { plan: { entries, pending: losses } } = plan([card({ tcg_card_id: 'zz1-2', variant: 'normal' }), card({ tcg_card_id: 'zz1-2', variant: null }),
      card({ tcg_card_id: 'zz1-2', variant: 'promo' }), card({ tcg_card_id: 'zz1-6', variant: 'holo' }), card({ tcg_card_id: 'zz1-6', variant: 'normal' }),
      // Reverse und Erstauflage sind eigene Drucke und werden nie umgedeutet; zwei erlaubte (normal und holo) sind nicht eindeutig.
      card({ tcg_card_id: 'zz1-2', variant: 'reverse_holo' }), card({ tcg_card_id: 'zz1-2', variant: 'holo', edition: '1st_edition' })]);
    expect(entries.map(e => [e.itemId, e.variant, e.note])).toEqual([['item-b', 'holo', 'Variante normal → holo (PKMN Studio)'],
      ['item-b', 'holo', 'Variante normal → holo (PKMN Studio)'], ['item-b', 'holo', 'Promo (PKMN Studio) · Variante normal → holo (PKMN Studio)']]);
    expect(losses.map(l => l.reason)).toEqual(['variant-not-allowed', 'variant-not-allowed', 'variant-not-allowed', 'variant-not-allowed']);
    expect(plan([card({ tcg_card_id: 'zz1-5', variant: 'holo' })]).plan.entries.map(e => [e.variant, e.note])).toEqual([['holo', '']]);
  });
  test('Zustände und Sprachen: M → MT, übrige gleich; JP → ja; fehlende Sprache → de mit Notiz', () => {
    const { entries } = plan(['M', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'].map(condition => card({ condition })).concat(card({ language: 'JP' }), card({ language: null }))).plan;
    expect(entries.map(e => e.condition)).toEqual(['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO', 'NM', 'NM']);
    expect(entries.slice(-2).map(e => [e.language, e.note])).toEqual([['ja', ''], ['de', 'Sprache fehlte (PKMN Studio)']]);
  });
  test('Verluste bei Karten: Variante, Sprache, ohne ID, ohne Katalog, mehrdeutig, verkauft, anderes Spiel, Zustand, Menge', () => {
    const result = plan([card({ tcg_card_id: 'zz1-5', variant: 'reverse_holo', edition: '1st_edition' }), card({ language: 'XX' }), card({ language: 'CH' }),
      card({ tcg_card_id: null }), card({ tcg_card_id: 'zz1-9' }), card({ tcg_card_id: 'zz1-4' }), card({ tcg_card_id: 'zz1-3' }),
      card({ status: 'sold', quantity: 2, tcg_card_id: null }), card({ game: 'mtg' }), card({ condition: 'XX' }), card({ quantity: 0 }), card({ status: 'lent' })]);
    expect(result.plan.entries).toEqual([]);
    expect(result.plan.pending.map(l => l.reason)).toEqual(['variant-not-allowed', 'unsupported-language', 'language-choice', 'unmatched-no-id',
      'unmatched-no-id', 'unmatched-not-found', 'unmatched-ambiguous', 'unmatched-no-id', 'other-game', 'invalid-condition', 'invalid-quantity', 'unknown-status']);
    // Liste „Zu klären“ (Nachtrag Abgleich §2): Angaben der Zeile, so weit übersetzbar, und das schon gefundene Objekt.
    expect(result.plan.pending[0]).toEqual({ reason: 'variant-not-allowed', kind: 'card', gameId: 'pokemon', name: 'Testkarte', setName: 'Testset', number: '1/99',
      category: null, variant: 'firstEdition', language: 'de', condition: 'NM', quantity: 1, purchaseMinor: 150, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04',
      folderRef: '1', note: '', status: 'active', statusAt: null, itemId: 'item-d' });
    expect(result.plan.pending.slice(1, 3).map(p => [p.language, p.itemId ?? null])).toEqual([[null, null], [null, 'item-a']]);
    expect(result.plan.pending.slice(7, 9).map(p => [p.status, p.quantity, p.gameId])).toEqual([['sold', 2, 'pokemon'], ['active', 1, 'magic']]);
    expect(result.plan.pending.slice(9).map(p => [p.condition, p.quantity])).toEqual([[null, 1], ['NM', 0], ['NM', 1]]);
  });
  test('kein Namensabgleich: Karte ohne ID-Treffer bleibt Verlust, auch wenn der Name passt', () => {
    expect(plan([card({ tcg_card_id: null, name: 'item-a' })]).plan.pending.map(l => l.reason)).toEqual(['unmatched-no-id']);
  });
  test('Set und Nummer (Nachtrag Abgleich §1): ohne Cardmarket-ID oder ohne Katalogtreffer über gelerntes Set und übersetzte Nummer', () => {
    const result = plan([card({ tcg_card_id: 'zz1-7', variant: 'holo' }), card({ tcg_card_id: 'zz1-10' }), card({ tcg_card_id: 'zz1-TG3', variant: 'holo' })]);
    expect(result.plan.entries.map(e => [e.itemId, e.variant])).toEqual([['item-n7', 'holo'], ['item-n4', 'normal'], ['item-tg3', 'holo']]);
    expect(result.plan.pending).toEqual([]);
    expect(result.summary.imported.bySetNumber).toBe(3);
  });
  test('Set und Nummer nur eindeutig; kein Namensabgleich; ungelerntes Set und Zeilen ohne PKMN-Karte bleiben offen', () => {
    // zz1-8: „8“ und „008“ sind nach der Übersetzung gleich → mehrdeutig. zz1-9: gleicher Name, andere Nummer → offen.
    const result = plan([card({ tcg_card_id: 'zz1-8' }), card({ tcg_card_id: 'zz1-9', name: 'Testkarte' }), card({ tcg_card_id: 'zz2-1' }),
      card({ tcg_card_id: null, set_number: '007/198' })]);
    expect(result.plan.entries).toEqual([]);
    expect(result.plan.pending.map(l => l.reason)).toEqual(['unmatched-ambiguous', 'unmatched-no-id', 'unmatched-no-id', 'unmatched-no-id']);
    expect(result.summary.imported.bySetNumber).toBe(0);
  });
  test('TCG-17: Cardmarket-Treffer mit anderer Nummer gilt nicht; Rückfall über Set und Nummer, sonst „Zu klären“ wie ohne Treffer', () => {
    // zz1-11 (Nummer 7): Treffer 212 verworfen, Set und Nummer treffen item-n7. zz1-12 (Nummer 62): verworfen, im Set keine 62 → offen.
    // zz1-13 (Nummer 9): von zwei Treffern passt nur einer.
    const result = plan([card({ tcg_card_id: 'zz1-11' }), card({ tcg_card_id: 'zz1-12' }), card({ tcg_card_id: 'zz1-13' })]);
    expect(result.plan.entries.map(e => e.itemId)).toEqual(['item-n7', 'item-n9']);
    expect(result.plan.pending.map(p => [p.reason, p.itemId ?? null])).toEqual([['unmatched-not-found', null]]);
    expect(result.summary.imported.bySetNumber).toBe(1);
    expect(result.summary.dropped.cardmarketMismatch).toBe(2);
    expect(plan([card()]).summary.dropped.cardmarketMismatch).toBe(0);
  });
  test('TCG-17: CC-Treffer gilt für Classic-Collection-Karten aus PKMN; Hauptset-Karte mit CC-Treffer geht über den Rückfall', () => {
    // cel25c-2_A und cel25-15A1: Treffer bleibt, kein Rückfall auf item-cel2. cel25-2 (Hauptset): CC001 verworfen, Rückfall auf item-cel2.
    const result = plan([card({ tcg_card_id: 'cel25c-2_A', variant: 'holo' }), card({ tcg_card_id: 'cel25-15A1', variant: 'holo' }),
      card({ tcg_card_id: 'cel25-2', variant: 'holo' })]);
    expect(result.plan.entries.map(e => e.itemId)).toEqual(['item-cc1', 'item-cc3', 'item-cel2']);
    expect(result.summary.dropped.cardmarketMismatch).toBe(1); expect(result.summary.imported.bySetNumber).toBe(1);
  });
  test('Set verteilt auf zwei Packbinder-Sets (Entscheid Orchestrator 29.10.2026): Nummer in genau einem Set mit genau einer Karte', () => {
    // zz3-1: nur im Hauptset → Treffer. zz3-2: in beiden Sets → offen. zz3-3: in keinem → offen.
    const result = plan([card({ tcg_card_id: 'zz3-1' }), card({ tcg_card_id: 'zz3-2' }), card({ tcg_card_id: 'zz3-3' })]);
    expect(result.plan.entries.map(e => e.itemId)).toEqual(['item-m1']);
    expect(result.plan.pending.map(p => p.reason)).toEqual(['unmatched-ambiguous', 'unmatched-no-id']);
    expect(result.summary.imported.bySetNumber).toBe(1);
  });
  test('Sprachen (Nachtrag Abgleich §1): Pokémon kennt ko, zh-Hans und zh-Hant; KO → ko, CH ist nicht eindeutig (Sprache wählen)', () => {
    expect(pokemon.languages).toEqual(expect.arrayContaining(['ko', 'zh-Hans', 'zh-Hant']));
    const result = plan([card({ language: 'KO' }), card({ language: 'CH' })], [product({ language: 'KO' }), product({ language: 'CH' })]);
    expect(result.plan.entries.map(e => [e.itemId, e.language])).toEqual([['item-a', 'ko'], ['sealed-a', 'ko']]);
    expect(result.plan.pending.map(l => [l.kind, l.reason])).toEqual([['card', 'language-choice'], ['sealed', 'language-choice']]);
  });
  // Gegenlesen PR #61, Befund 2: die eindeutige Variantenanpassung gilt vor „Sprache wählen“ und steht mit Notiz an der Zeile; ist die
  // Variante gar nicht erlaubt, bleibt der Grund die Variante (vollständiges Zuordnen).
  test('Sprache wählen nach der Varianten-Regel: CH und normal auf einer reinen Holo-Karte wird holo mit Notiz', () => {
    const result = plan([card({ language: 'CH', tcg_card_id: 'zz1-2', variant: 'normal' }), card({ language: 'CH', tcg_card_id: 'zz1-2', variant: 'reverse_holo' })]);
    expect(result.plan.pending.map(p => [p.reason, p.itemId, p.variant, p.language, p.note])).toEqual([
      ['language-choice', 'item-b', 'holo', null, 'Variante normal → holo (PKMN Studio)'], ['variant-not-allowed', 'item-b', 'reverse', null, '']]);
  });
  test('Öffnungen (Spec Öffnen §4): geöffnetes Produkt wird Posten opened, Karten mit source_product_id sein Inhalt', () => {
    const opened = product({ id: 7001, name: 'Geöffnetes Display', status: 'opened', purchase_date: '2025-01-02' });
    const result = plan([card({ source_product_id: 7001, purchase_price: 0, created_at: '2025-04-03T22:00:00.000Z' }),
      card({ source_product_id: 7001, purchase_price: 2, created_at: '2025-04-01T08:00:00+00:00', quantity: 2 }),
      // Verlorene Karte der Öffnung: zählt fürs Öffnungsdatum nicht anders als die übrigen, bleibt aber Verlust.
      card({ source_product_id: 7001, tcg_card_id: null, created_at: '2025-03-30T08:00:00.000Z' })], [opened]);
    const display = result.plan.entries.find(e => e.status === 'opened')!;
    expect(display).toMatchObject({ itemId: 'sealed-a', ref: 'o7001', statusAt: '2025-03-30', condition: 'sealed', purchaseMinor: 10000, note: '' });
    // Der Kaufpreis des Inhalts wird beim Import neu verteilt; die Notiz „aus Öffnung“ entfällt, die Herkunft trägt den Verweis.
    expect(result.plan.entries.filter(e => e.openedFromRef === 'o7001').map(e => [e.itemId, e.quantity, e.purchaseMinor, e.note])).toEqual([['item-a', 1, 0, ''], ['item-a', 2, 200, '']]);
    expect(result.plan.pending.map(l => [l.kind, l.reason, l.openedFromRef, l.note])).toEqual([['card', 'unmatched-no-id', 'o7001', '']]);
    expect(result.summary.imported.status).toEqual({ active: 3, opened: 1, sold: 0 });
  });
  test('Öffnungsdatum ohne Karten ist das Kaufdatum; Zustand „opened“ zählt als Öffnung; Herkunft nur auf geöffnete Posten', () => {
    const result = plan([card({ source_product_id: 7003, created_at: '2025-05-05T00:00:00Z' }), card({ source_product_id: 7004 })],
      [product({ id: 7002, status: 'active', condition: 'opened', purchase_date: '2025-02-03' }), product({ id: 7003, name: 'Aktive Box' }),
        product({ id: 7004, name: 'Fremdes Display', status: 'opened', game: 'yu-gi-oh' })]);
    expect(result.plan.entries.filter(e => e.status === 'opened').map(e => [e.ref, e.statusAt])).toEqual([['o7002', '2025-02-03']]);
    // Ohne geöffneten Posten als Ziel bleibt die Karte aktiv ohne Herkunft, mit der Notiz von bisher.
    expect(result.plan.entries.filter(e => e.itemId === 'item-a').map(e => [e.openedFromRef ?? null, e.note])).toEqual([[null, 'aus Öffnung: Aktive Box'], [null, 'aus Öffnung: Fremdes Display']]);
  });
  test('Verkauft (Spec Öffnen §4): Posten sold mit Verkaufsdatum, Preis und Plattform in der Notiz', () => {
    const result = plan([card({ status: 'sold', sold_price: 12.5, sold_date: '2025-07-08', sold_platform: 'Cardmarket', notes: 'Eigene Notiz' })],
      [product({ status: 'sold', sold_price: 80, sold_date: null, sold_platform: null }), product({ status: 'sold', sold_date: 'kaputt' })]);
    expect(result.plan.entries.map(e => [e.status, e.statusAt, e.note])).toEqual([
      ['sold', '2025-07-08', 'Eigene Notiz · verkauft für 12,50 € über Cardmarket (PKMN Studio)'], ['sold', null, 'verkauft für 80,00 € (PKMN Studio)'], ['sold', null, 'verkauft (PKMN Studio)']]);
    expect(result.summary.dropped.invalidDate).toBe(1);
    expect(result.summary.imported.status).toEqual({ active: 0, opened: 0, sold: 3 });
  });
  test('Sealed in der Liste „Zu klären“: Art, Sprache der Zuordnung, Status, Kaufpreis mit Versand, Notiz; Inhalt ohne Öffnung mit Notiz', () => {
    const result = plan([card({ tcg_card_id: null, source_product_id: 7101 })], [product({ id: 7101, name: 'Fremde Box', game: 'yu-gi-oh', type: 'ETB', status: 'opened',
      quantity: 2, purchase_price: 10, shipping_cost: 1, notes: 'Eigene Notiz' }), product({ language: 'CH', status: 'sold', sold_date: '2025-08-01', sold_price: 5 })]);
    expect(result.plan.pending.map(p => [p.reason, p.kind, p.gameId, p.category, p.language, p.condition, p.status, p.statusAt, p.purchaseMinor, p.note, p.itemId ?? null])).toEqual([
      ['unmatched-no-id', 'card', 'pokemon', null, 'de', 'NM', 'active', null, 150, 'aus Öffnung: Fremde Box', null],
      ['other-game', 'sealed', null, 'etb_bundle', 'de', 'sealed', 'opened', '2025-03-04', 1050, 'Eigene Notiz · Versand 1,00 € anteilig im Kaufpreis (PKMN Studio)', null],
      ['language-choice', 'sealed', 'pokemon', 'display', null, 'sealed', 'sold', '2025-08-01', 10000, 'verkauft für 5,00 € (PKMN Studio)', 'sealed-a']]);
  });
  test('Notizen über 500 Zeichen werden gekürzt und gezählt', () => {
    const result = plan([card({ notes: 'x'.repeat(600) })]);
    expect(result.plan.entries[0].note).toHaveLength(500);
    expect(result.summary.dropped.noteTruncated).toBe(1);
  });
  test('Sealed mit Katalog: Sprache wie geliefert, Versand anteilig auf den Stückpreis, Notiz', () => {
    const result = plan([], [product({ quantity: 2, purchase_price: 100, shipping_cost: 5, language: 'DE', condition: 'damaged' })]);
    expect(result.plan.entries).toEqual([{ itemId: 'sealed-a', ownProductRef: null, quantity: 2, language: 'de', variant: null, condition: 'damaged',
      purchaseMinor: 10250, purchaseCurrency: 'EUR', purchaseDate: '2025-01-02', folderRef: '1', note: 'Versand 5,00 € anteilig im Kaufpreis (PKMN Studio)' }]);
  });
  test('Sealed: gelieferte Sprache geht vor; nicht unterstützte Sprache ist Verlust, auch mit Zuordnung; ohne Angabe die Sprache der Zuordnung', () => {
    const result = plan([], [product({ language: 'XX' }), product({ language: 'CH' }), product({ language: null }), product({ language: null, catalog_product_id: null })]);
    expect(result.plan.pending.map(l => l.reason)).toEqual(['unsupported-language', 'language-choice']);
    expect(result.plan.entries.map(e => [e.language, e.note])).toEqual([['en', ''], ['de', 'Sprache fehlte (PKMN Studio)']]);
  });
  test('Sealed ohne Katalog oder ohne Treffer: eigenes Produkt mit Name, Art und Sprache, gleiche Produkte zusammengefasst', () => {
    // 502 hat eine Cardmarket-ID ohne Katalog-Treffer: eigenes Produkt mit der gelieferten Sprache (EN), nicht der der Zuordnung (DE).
    const result = plan([], [product({ catalog_product_id: null, type: 'ETB', name: 'Eigene Box' }), product({ catalog_product_id: 502, type: 'ETB', name: 'Eigene Box', language: 'EN' }),
      product({ catalog_product_id: null, type: 'ETB', name: 'Eigene Box', language: 'EN' }), product({ catalog_product_id: null, type: 'Sonstige', name: 'Etwas anderes' })]);
    expect(result.plan.ownProducts).toEqual([
      { ref: 'p1', gameId: 'pokemon', kind: 'sealed', name: 'Eigene Box', category: 'etb_bundle', languages: ['de', 'en'], variants: [] },
      { ref: 'p2', gameId: 'pokemon', kind: 'sealed', name: 'Etwas anderes', category: 'other', languages: ['de'], variants: [] }]);
    expect(result.plan.entries.map(e => [e.ownProductRef, e.language])).toEqual([['p1', 'de'], ['p1', 'en'], ['p1', 'en'], ['p2', 'de']]);
  });
  test('Status: bestellt mit Notiz, verkauft und geöffnet übernommen, Fremdspiel als eigenes Produkt oder Verlust', () => {
    const result = plan([], [product({ status: 'ordered' }), product({ status: 'sold' }), product({ status: 'active', condition: 'opened' }),
      product({ game: 'one-piece', catalog_product_id: null, type: 'Booster Box', name: 'Fremdes Display', language: 'EN' }), product({ game: 'one-piece', catalog_product_id: null, language: 'DE' }), product({ game: 'yu-gi-oh', catalog_product_id: null }),
      product({ language: 'KR', catalog_product_id: null })]);
    expect(result.plan.entries.map(e => [e.status ?? 'active', e.note])).toEqual([['active', 'bestellt (PKMN Studio)'], ['sold', 'verkauft (PKMN Studio)'], ['opened', ''], ['active', '']]);
    expect(result.plan.ownProducts).toEqual([expect.objectContaining({ gameId: 'one-piece', name: 'Fremdes Display', category: 'display' })]);
    expect(result.plan.pending.map(l => l.reason)).toEqual(['language-not-allowed', 'other-game', 'unsupported-language']);
  });
  test('benannte Feldverluste und nicht übernommene Tabellen werden gezählt', () => {
    const result = plan([card({ grade_company: 'PSA', grade_value: 10, manual_value: 50 })], [product({ ean: '1', sku: 'x' })], { watchlist: [{}, {}], price_alerts: [{}] });
    expect(result.summary.dropped).toMatchObject({ grading: 1, manualValue: 1, eanSku: 1 });
    expect(result.summary.notImportedTables).toEqual({ watchlist: 2, price_alerts: 1 });
  });
  test('jede Zeile landet als Posten oder benannter Verlust: Stück vorher = aktiv + geöffnet + verkauft + Verlust', () => {
    const cards = [card({ quantity: 4 }), card({ status: 'sold', quantity: 2 }), card({ language: 'KO', quantity: 3 }), card({ tcg_card_id: null }),
      card({ source_product_id: 9001, quantity: 6 }), card({ tcg_card_id: 'zz1-2', variant: 'normal', quantity: 2 })];
    const products = [product({ quantity: 2 }), product({ id: 9001, status: 'opened', quantity: 5 }), product({ catalog_product_id: null }), product({ status: 'sold', quantity: 3 })];
    const { summary } = plan(cards, products);
    const lost = Object.values(summary.pending).reduce((sum, l) => sum + l.pieces, 0);
    const { active, opened, sold } = summary.imported.status;
    expect(summary.source.pieces).toBe(29);
    expect([active, opened, sold, lost]).toEqual([18, 5, 5, 1]);
    expect(active + opened + sold).toBe(summary.imported.pieces);
    expect(active + opened + sold + lost).toBe(summary.source.pieces);
    expect(summary.source.rows).toBe(summary.imported.entries + Object.values(summary.pending).reduce((sum, l) => sum + l.rows, 0));
  });
});

// Kleiner ZIP-Schreiber nur für Tests (Methode 0 oder 8, ohne Datenbeschreiber).
function zipOf(files: { name: string; data: Buffer }[], deflate = true): Buffer {
  const locals: Buffer[] = []; const centrals: Buffer[] = []; let offset = 0;
  for (const file of files) {
    const body = deflate ? deflateRawSync(file.data) : file.data; const name = Buffer.from(file.name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(file.data), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(file.data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc32(file.data), 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(file.data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, body); centrals.push(central, name); offset += 30 + name.length + body.length;
  }
  const dir = Buffer.concat(centrals); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
describe('Einlesen der Exportdatei', () => {
  const json = Buffer.from(JSON.stringify(doc([card()], [])));
  test('JSON oder ZIP mit daten.json (gepackt oder gespeichert)', () => {
    for (const bytes of [json, zipOf([{ name: 'karten.csv', data: Buffer.from('a;b') }, { name: 'daten.json', data: json }]), zipOf([{ name: 'daten.json', data: json }], false)])
      expect(readPkmnExport(bytes).daten.cards).toHaveLength(1);
  });
  test('mehrdeutige oder unvollständige Archive, gekappte Exporte, fremde Formate und zu große Dateien werden abgelehnt', () => {
    expect(() => readPkmnExport(zipOf([{ name: 'daten.json', data: json }, { name: 'x/daten.json', data: json }]))).toThrow(/daten\.json/);
    expect(() => readPkmnExport(zipOf([{ name: 'karten.csv', data: Buffer.from('a') }]))).toThrow(/daten\.json/);
    expect(() => readPkmnExport(Buffer.from(JSON.stringify(doc([], [], {}, true))))).toThrow(/gekappt/);
    expect(() => readPkmnExport(Buffer.from(JSON.stringify({ ...doc([], []), kopf: { format: 'anders/1', abgeschnitten: false } })))).toThrow();
    expect(() => readPkmnExport(json, { maxBytes: 10 })).toThrow(/zu groß/);
    // Kaputtes JSON: die Meldung nennt keine Teile der Datei (Node zitiert sonst die Eingabe, Review Focus 2).
    expect(() => readPkmnExport(Buffer.from('{"name":"Erfundener Name" x}'))).toThrow(/^Export ist kein gültiges JSON$/);
    expect(() => readPkmnExport(Buffer.from('Erfundener Name'))).toThrow(/^Export ist kein gültiges JSON$/);
    expect(() => readPkmnExport(zipOf([{ name: 'daten.json', data: json }]), { maxBytes: json.length - 1 + 200 })).not.toThrow();
    expect(() => readPkmnExport(zipOf([{ name: 'daten.json', data: Buffer.concat([json, Buffer.alloc(400, 32)]) }]), { maxBytes: json.length + 200 })).toThrow(/zu groß/);
  });
  // PKMN Studio kappt je Tabelle (`kopf.tabellen.<t>.abgeschnitten`); `kopf.abgeschnitten` ist das Oder über alle Tabellen und CSV-Dateien.
  const capped = (tabellen: Record<string, boolean>) => Buffer.from(JSON.stringify({ ...doc([card()], [], { price_history: [{ id: 1 }] }),
    kopf: { format: 'pkmn.studio-datenexport/1', abgeschnitten: Object.values(tabellen).some(Boolean),
      tabellen: Object.fromEntries(Object.entries(tabellen).map(([t, a]) => [t, { zeilen: 1, bytes: 1, abgeschnitten: a, grund: a ? 'zeilen' : null }])) } }));
  test('eine gekappte, nicht gelesene Tabelle wird gezählt, der Export bleibt lesbar', () => {
    const result = readPkmnExport(capped({ portfolios: false, cards: false, products: false, price_history: true }));
    expect(result.daten.cards).toHaveLength(1);
    expect(result.truncatedUnreadTables).toBe(1);
    expect(planPkmnImport(result, ids, lookup, { cardsInSet }).summary.truncatedUnreadTables).toBe(1);
    expect(readPkmnExport(json).truncatedUnreadTables).toBe(0);
  });
  test('eine gekappte gelesene Tabelle oder eine Kappung ohne Angabe je gelesener Tabelle bleibt abgelehnt', () => {
    for (const t of ['cards', 'products', 'portfolios'])
      expect(() => readPkmnExport(capped({ portfolios: t === 'portfolios', cards: t === 'cards', products: t === 'products', price_history: true }))).toThrow(/gekappt/);
    expect(() => readPkmnExport(capped({ cards: false, price_history: true }))).toThrow(/gekappt/);
  });
});
