import { gameModules } from '../../../src/core/modules/games';
import type { CatalogKeyMatch, CatalogSetCard, ImportEntry, ImportFolder, ImportOwnProduct, ImportPending, ImportPlan } from '../../../src/core/exchange/import-plan';
import type { IdMap } from './id-map';
import { cardNumberKey, numbersAgree } from './number';
import type { PkmnCard, PkmnExport, PkmnProduct } from './export';

// Regeln Spec Umzug §2.2, Spec Öffnen §4 (Öffnungen, Verkäufe, Varianten-Regel) und Nachtrag Abgleich §1 (Set und Nummer, Sprachen).
// Reiner Plan ohne Datenbank: Katalogtreffer liefern `lookup` und `cardsInSet` (im Betrieb der Kern), kein Namensabgleich. Was nicht
// übernommen werden kann, kommt mit Grund in die Liste „Zu klären“ (Nachtrag Abgleich §2), keine Zeile geht verloren.
const GAME = 'pokemon';
const SOURCE = 'cardmarket';
/** Fremdspiele aus PKMN Studio (`products.game`), die Packbinder als Spiel kennt; nur als eigene Produkte. */
const FOREIGN_GAMES: Record<string, string> = { mtg: 'magic', 'one-piece': 'one-piece', lorcana: 'lorcana', riftbound: 'riftbound' };
const LANGUAGES: Record<string, string> = { DE: 'de', EN: 'en', JP: 'ja', FR: 'fr', IT: 'it', ES: 'es', PT: 'pt', KO: 'ko' };
/** PKMN `CH` unterscheidet vereinfachtes und traditionelles Chinesisch nicht: die Sprache wählt der Eigentümer (Nachtrag Abgleich §1). */
const LANGUAGE_CHOICE = 'CH';
const CONDITIONS: Record<string, string> = { M: 'MT', NM: 'NM', EX: 'EX', GD: 'GD', LP: 'LP', PL: 'PL', PO: 'PO' };
const VARIANTS: Record<string, string> = { normal: 'normal', holo: 'holo', reverse_holo: 'reverse', promo: 'normal' };
const CATEGORIES: Record<string, string> = { 'Display (18)': 'display', 'Display (36)': 'display', Display: 'display', 'Booster Box': 'display',
  ETB: 'etb_bundle', 'PC ETB': 'etb_bundle', Bundle: 'etb_bundle', Tin: 'tin', 'Mini Tin': 'tin', 'Collection Box': 'box_collection',
  'Premium Collection': 'box_collection', Blister: 'blister' };
const NOTE_MAX = 500;
const PRICE_MAX = 10_000_000;

export type CatalogLookup = (query: { gameId: string; kind: 'card' | 'sealed'; source: string; externalId: string }) => CatalogKeyMatch[];
export type SetLookup = (query: { gameId: string; setId: string }) => CatalogSetCard[];
export type LossReason = 'unmatched-no-id' | 'unmatched-not-found' | 'unmatched-ambiguous' | 'variant-not-allowed' | 'unsupported-language'
  | 'language-choice' | 'language-not-allowed' | 'other-game' | 'invalid-condition' | 'invalid-quantity' | 'unknown-status';
export type PkmnSummary = {
  source: { rows: number; pieces: number; folders: number };
  /** `status`: Stück je Status; Stück vorher = aktiv + geöffnet + verkauft + „Zu klären“. `bySetNumber`: Kartenzeilen über Set und Nummer. */
  imported: { entries: number; pieces: number; ownProducts: number; folders: number; status: { active: number; opened: number; sold: number }; bySetNumber: number };
  /** Zeilen und Stück der Liste „Zu klären“ je Grund. */
  pending: Partial<Record<LossReason, { rows: number; pieces: number }>>;
  /** `cardmarketMismatch`: Kartenzeilen, deren Cardmarket-ID nur Katalogkarten mit anderer Nummer trifft (TCG-17); weiter wie ohne ID. */
  dropped: { grading: number; manualValue: number; eanSku: number; noteTruncated: number; invalidDate: number; invalidPrice: number; cardmarketMismatch: number };
  notImportedTables: Record<string, number>;
  /** Gekappte Tabellen im Export, die der Import nicht liest (gekappte gelesene Tabellen lehnt `readPkmnExport` ab). */
  truncatedUnreadTables: number;
};
export type PkmnPlan = { plan: ImportPlan & { pending: ImportPending[] }; summary: PkmnSummary };

const manifestOf = (gameId: string) => gameModules().find(g => g.manifest.id === gameId)!.manifest;
const euro = (value: number) => value.toFixed(2).replace('.', ',');

export function planPkmnImport(doc: PkmnExport, ids: IdMap, lookup: CatalogLookup, opts: { cardsInSet?: SetLookup; now?: Date } = {}): PkmnPlan {
  const now = opts.now ?? new Date(); const cardsInSet = opts.cardsInSet ?? (() => []);
  const { portfolios, cards, products } = doc.daten;
  const summary: PkmnSummary = { source: { rows: cards.length + products.length, pieces: 0, folders: portfolios.length },
    imported: { entries: 0, pieces: 0, ownProducts: 0, folders: 0, status: { active: 0, opened: 0, sold: 0 }, bySetNumber: 0 }, pending: {},
    dropped: { grading: 0, manualValue: 0, eanSku: 0, noteTruncated: 0, invalidDate: 0, invalidPrice: 0, cardmarketMismatch: 0 }, notImportedTables: { ...doc.otherTables },
    truncatedUnreadTables: doc.truncatedUnreadTables };
  const held: ImportPending[] = []; const entries: ImportEntry[] = []; const ownProducts: ImportOwnProduct[] = [];
  const ownByKey = new Map<string, ImportOwnProduct>();
  const tomorrow = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);

  // Ordner gleichen Namens; Packbinder unterscheidet Namen ohne Groß-/Kleinschreibung und erlaubt höchstens 60 Zeichen.
  const folders: ImportFolder[] = []; const taken = new Set<string>();
  for (const p of portfolios) {
    const base = (p.name.trim() || `Ordner ${p.id}`).slice(0, 60); let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base.slice(0, 60 - ` (${n})`.length)} (${n})`;
    taken.add(name.toLowerCase()); folders.push({ ref: String(p.id), name });
  }
  const folderRef = (id: number | null) => id !== null && portfolios.some(p => p.id === id) ? String(id) : null;
  const productNames = new Map(products.map(p => [p.id, p.name]));

  // Liste „Zu klären“: Angaben der Zeile, so weit übersetzbar (sonst leer); `found` ergänzt, was der Plan schon weiß (etwa das gefundene
  // Objekt oder die Sprache der Zuordnung). Inhalt einer Öffnung bekommt seine Herkunft unten, wenn das Produkt geöffnet übernommen wird.
  const heldContent: { row: ImportPending; productId: number; own: string | null; extra: string[] }[] = [];
  const lose = (row: PkmnCard | PkmnProduct, source: 'card' | 'product', reason: LossReason, found: Partial<ImportPending> = {}, notes: string[] = []) => {
    const pieces = Math.max(row.quantity, 0);
    const total = summary.pending[reason] ??= { rows: 0, pieces: 0 }; total.rows++; total.pieces += pieces;
    const gameId = row.game === null || row.game === GAME ? GAME : FOREIGN_GAMES[row.game] ?? null;
    const lang = language(found.language !== undefined ? null : row.language);
    const extra = [...(typeof lang === 'object' && lang && found.language === undefined ? lang.extra : []), ...notes];
    let status: ImportPending['status'] = 'active'; let statusAt: string | null = null;
    if (row.status === 'sold') { const sold = sale(row); status = 'sold'; statusAt = sold.statusAt ?? null; extra.push(sold.extra); }
    const base = { reason, gameId, quantity: pieces, purchaseCurrency: 'EUR', purchaseDate: date(row.purchase_date), folderRef: folderRef(row.portfolio_id),
      language: typeof lang === 'object' && lang ? lang.language : null };
    let line: ImportPending;
    if (source === 'card') {
      const card = row as PkmnCard;
      line = { ...base, kind: 'card', name: (card.name.trim() || 'Karte (PKMN Studio)').slice(0, 200), setName: card.set_name, number: card.set_number,
        category: null, variant: card.edition === '1st_edition' ? 'firstEdition' : card.edition === 'shadowless' ? 'normal' : VARIANTS[card.variant ?? 'normal'] ?? null,
        condition: CONDITIONS[card.condition ?? 'NM'] ?? null, purchaseMinor: price(card.purchase_price), note: '', status, statusAt, ...found };
    } else {
      const product = row as PkmnProduct; const shipping = product.shipping_cost ?? 0;
      if (product.status === 'ordered') extra.push('bestellt (PKMN Studio)');
      if (shipping > 0) extra.push(`Versand ${euro(shipping)} € anteilig im Kaufpreis (PKMN Studio)`);
      if (status === 'active' && (product.status === 'opened' || product.condition === 'opened')) { status = 'opened'; statusAt = openedOn.get(product.id) ?? base.purchaseDate; }
      line = { ...base, kind: 'sealed', name: (product.name.trim() || 'Produkt (PKMN Studio)').slice(0, 200), setName: null, number: null,
        category: CATEGORIES[product.type] ?? 'other', variant: null,
        condition: product.condition === null || product.condition === 'sealed' || product.condition === 'opened' ? 'sealed' : product.condition === 'damaged' ? 'damaged' : null,
        purchaseMinor: price(product.purchase_price === null ? null : product.purchase_price + (pieces > 0 ? shipping / pieces : 0)), note: '', status, statusAt, ...found };
    }
    held.push(line);
    if (source === 'card' && (row as PkmnCard).source_product_id !== null && productNames.has((row as PkmnCard).source_product_id!))
      heldContent.push({ row: line, productId: (row as PkmnCard).source_product_id!, own: row.notes, extra });
    else line.note = note(row.notes, extra);
  };
  const note = (own: string | null, extra: string[]) => {
    const value = [own?.trim() ?? '', ...extra].filter(Boolean).join(' · ');
    if (value.length <= NOTE_MAX) return value;
    summary.dropped.noteTruncated++; return value.slice(0, NOTE_MAX);
  };
  const date = (value: string | null) => {
    if (value === null) return null;
    const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0];
    const valid = day && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day && day <= tomorrow;
    if (!valid) { summary.dropped.invalidDate++; return null; }
    return day;
  };
  const price = (unit: number | null) => {
    if (unit === null) return null;
    const minor = Math.round(unit * 100);
    if (!Number.isFinite(minor) || minor < 0 || minor > PRICE_MAX) { summary.dropped.invalidPrice++; return null; }
    return minor;
  };
  const language = (value: string | null): { language: string; extra: string[] } | 'choice' | null =>
    value === null ? { language: 'de', extra: ['Sprache fehlte (PKMN Studio)'] } : LANGUAGES[value] ? { language: LANGUAGES[value], extra: [] }
      : value === LANGUAGE_CHOICE ? 'choice' : null;
  // Set und Nummer (Nachtrag Abgleich §1, Entscheid Orchestrator 29.10.2026): die übersetzte Nummer trifft in genau einem der gelernten
  // Packbinder-Sets der PKMN-Karte genau eine aktive Karte; Treffer in mehreren Sets sind mehrdeutig. Nie über den Namen.
  const setCards = new Map<string, CatalogSetCard[]>();
  const bySetNumber = (cardId: string | null): CatalogKeyMatch[] => {
    const print = cardId ? ids.prints?.get(cardId) : undefined; const setIds = print ? ids.sets?.get(print.set) ?? [] : [];
    const key = print && cardNumberKey(print.number); if (!key) return [];
    return setIds.flatMap(setId => {
      if (!setCards.has(setId)) setCards.set(setId, cardsInSet({ gameId: GAME, setId }));
      return setCards.get(setId)!.filter(c => c.number !== null && cardNumberKey(c.number) === key);
    });
  };
  const push = (entry: ImportEntry) => {
    entries.push(entry); summary.imported.entries++; summary.imported.pieces += entry.quantity; summary.imported.status[entry.status ?? 'active'] += entry.quantity;
  };
  // Verkauf (Spec Öffnen §4): Datum als `statusAt`, Preis und Plattform in der Notiz, bis die Aktion „Verkaufen“ gebaut ist.
  const sale = (row: PkmnCard | PkmnProduct): Pick<ImportEntry, 'status' | 'statusAt'> & { extra: string } => {
    const amount = row.sold_price !== null && row.sold_price >= 0 ? ` für ${euro(row.sold_price)} €` : '';
    const platform = row.sold_platform?.trim() ? ` über ${row.sold_platform.trim()}` : '';
    return { status: 'sold', statusAt: date(row.sold_date), extra: `verkauft${amount}${platform} (PKMN Studio)` };
  };
  // PKMN speichert kein Öffnungsdatum: frühestes Anlagedatum der Karten aus dem Produkt, sonst sein Kaufdatum (Spec Öffnen §4).
  const openedOn = new Map<number, string>();
  for (const row of cards) {
    const day = row.source_product_id !== null ? /^\d{4}-\d{2}-\d{2}/.exec(row.created_at ?? '')?.[0] : undefined;
    if (day && day <= tomorrow && (!openedOn.has(row.source_product_id!) || day < openedOn.get(row.source_product_id!)!)) openedOn.set(row.source_product_id!, day);
  }
  // Karten mit `source_product_id`: Herkunft, wenn das Produkt ein geöffneter Posten wird, sonst Notiz „aus Öffnung“ wie bisher.
  const pending: { entry: ImportEntry; productId: number; own: string | null; extra: string[] }[] = [];
  const openingRefs = new Map<number, string>();
  const validQuantity = (q: number) => Number.isInteger(q) && q >= 1 && q <= 10000;

  for (const row of cards) {
    summary.source.pieces += Math.max(row.quantity, 0);
    if (row.grade_company) summary.dropped.grading++;
    if (row.manual_value !== null) summary.dropped.manualValue++;
    if (row.game !== null && row.game !== GAME) { lose(row, 'card', 'other-game'); continue; }
    if (row.status !== 'active' && row.status !== 'sold') { lose(row, 'card', 'unknown-status'); continue; }
    if (!validQuantity(row.quantity)) { lose(row, 'card', 'invalid-quantity'); continue; }
    const condition = CONDITIONS[row.condition ?? 'NM']; if (!condition) { lose(row, 'card', 'invalid-condition'); continue; }
    const lang = language(row.language); if (!lang) { lose(row, 'card', 'unsupported-language'); continue; }
    const cm = row.tcg_card_id ? ids.cards.get(row.tcg_card_id) : undefined;
    const byCm = cm === undefined ? [] : lookup({ gameId: GAME, kind: 'card', source: SOURCE, externalId: String(cm) });
    // TCG-17: PKMN Studio trägt teils die Cardmarket-ID einer anderen Karte; ein Treffer gilt nur mit passender Nummer.
    const print = row.tcg_card_id ? ids.prints?.get(row.tcg_card_id) : undefined;
    let matches = byCm.filter(hit => numbersAgree(print, hit.number)); let viaSet = false;
    if (byCm.length && !matches.length) summary.dropped.cardmarketMismatch++;
    // Ohne Cardmarket-ID oder ohne Katalogtreffer über Set und Nummer; ein mehrdeutiger Schlüssel bleibt mehrdeutig.
    if (!matches.length) { matches = bySetNumber(row.tcg_card_id); viaSet = matches.length === 1; }
    if (matches.length !== 1) { lose(row, 'card', matches.length ? 'unmatched-ambiguous' : cm === undefined ? 'unmatched-no-id' : 'unmatched-not-found'); continue; }
    const item = matches[0]; const extra = lang === 'choice' ? [] : [...lang.extra];
    // Erstauflage ist eine eigene Variante; Shadowless wird normal mit Notiz (Spec §2.2), unabhängig von der gelieferten Variante.
    let variant = row.edition === '1st_edition' ? 'firstEdition' : row.edition === 'shadowless' ? 'normal' : VARIANTS[row.variant ?? 'normal'];
    if (!row.edition && row.variant === 'promo') extra.push('Promo (PKMN Studio)');
    if (row.edition === 'shadowless') extra.push('Shadowless (PKMN Studio)');
    // Varianten-Regel (Spec Öffnen §4): normal bzw. holo passt nicht, die Karte erlaubt aber genau eine der beiden. Reverse und
    // Erstauflage sind eigene Drucke und werden nie umgedeutet.
    const plain = ['normal', 'holo'].filter(v => item.variants?.includes(v));
    if ((variant === 'normal' || variant === 'holo') && !item.variants?.includes(variant) && plain.length === 1) {
      extra.push(`Variante ${variant} → ${plain[0]} (PKMN Studio)`); variant = plain[0];
    }
    if (!variant || !item.variants?.includes(variant)) { lose(row, 'card', 'variant-not-allowed', { itemId: item.id }); continue; }
    // PKMN `CH`: erst nach der Varianten-Regel in die Liste, mit angepasster Variante und ihrer Notiz (Gegenlesen PR #61, Befund 2).
    if (lang === 'choice') { lose(row, 'card', 'language-choice', { itemId: item.id, variant }, extra); continue; }
    if (!(item.languages?.length ? item.languages : manifestOf(GAME).languages).includes(lang.language)) { lose(row, 'card', 'language-not-allowed', { itemId: item.id }); continue; }
    const sold = row.status === 'sold' ? sale(row) : null; if (sold) extra.push(sold.extra);
    if (viaSet) summary.imported.bySetNumber++;
    const entry: ImportEntry = { itemId: item.id, ownProductRef: null, quantity: row.quantity, language: lang.language, variant, condition, purchaseMinor: price(row.purchase_price),
      purchaseCurrency: 'EUR', purchaseDate: date(row.purchase_date), folderRef: folderRef(row.portfolio_id), note: '',
      ...(sold && { status: sold.status, statusAt: sold.statusAt }) };
    if (row.source_product_id !== null && productNames.has(row.source_product_id)) pending.push({ entry, productId: row.source_product_id, own: row.notes, extra });
    else entry.note = note(row.notes, extra);
    push(entry);
  }

  for (const row of products) {
    summary.source.pieces += Math.max(row.quantity, 0);
    if (row.ean || row.sku || row.sku_international) summary.dropped.eanSku++;
    const gameId = row.game === null || row.game === GAME ? GAME : FOREIGN_GAMES[row.game];
    if (!gameId) { lose(row, 'product', 'other-game'); continue; }
    const status: ImportEntry['status'] = row.status === 'sold' ? 'sold' : row.status === 'opened' || row.condition === 'opened' ? 'opened' : 'active';
    if (status === 'active' && row.status !== 'active' && row.status !== 'ordered') { lose(row, 'product', 'unknown-status'); continue; }
    if (!validQuantity(row.quantity)) { lose(row, 'product', 'invalid-quantity'); continue; }
    // „geöffnet“ ist in PKMN auch ein Zustand; am Posten trägt ihn der Status, der Zustand wird `sealed`.
    const condition = row.condition === null || row.condition === 'sealed' || row.condition === 'opened' ? 'sealed' : row.condition === 'damaged' ? 'damaged' : null;
    if (!condition) { lose(row, 'product', 'invalid-condition'); continue; }
    // Sprache wie geliefert (Spec §2.2); nur ohne Angabe die des verknüpften PKMN-Katalogprodukts, sonst de mit Notiz.
    const mapped = gameId === GAME && row.catalog_product_id !== null ? ids.products.get(row.catalog_product_id) : undefined;
    const lang = language(row.language ?? mapped?.lang ?? null); if (!lang) { lose(row, 'product', 'unsupported-language', { language: null }); continue; }
    const matches = mapped ? lookup({ gameId, kind: 'sealed', source: SOURCE, externalId: String(mapped.cm) }) : [];
    const item = matches.length === 1 ? matches[0] : null;
    if (lang === 'choice') { lose(row, 'product', 'language-choice', { language: null, itemId: item?.id ?? null }); continue; }
    if (!(item?.languages?.length ? item.languages : manifestOf(gameId).languages).includes(lang.language)) {
      lose(row, 'product', 'language-not-allowed', { language: lang.language, itemId: item?.id ?? null }); continue;
    }
    const extra = [...lang.extra];
    if (row.status === 'ordered') extra.push('bestellt (PKMN Studio)');
    const sold = status === 'sold' ? sale(row) : null; if (sold) extra.push(sold.extra);
    const shipping = row.shipping_cost ?? 0;
    if (shipping > 0) extra.push(`Versand ${euro(shipping)} € anteilig im Kaufpreis (PKMN Studio)`);
    let ownProductRef: string | null = null;
    if (!item) {
      // Ohne Cardmarket-ID oder ohne eindeutigen Katalogtreffer: eigenes Produkt mit Name, Art und Sprache (privat, ohne Beleg).
      const name = (row.name.trim() || 'Produkt (PKMN Studio)').slice(0, 120); const category = CATEGORIES[row.type] ?? 'other';
      const key = JSON.stringify([gameId, name, category]);
      let own = ownByKey.get(key);
      if (!own) { own = { ref: `p${ownProducts.length + 1}`, gameId, kind: 'sealed', name, category, languages: [], variants: [] }; ownProducts.push(own); ownByKey.set(key, own); }
      if (!own.languages.includes(lang.language)) own.languages.push(lang.language);
      ownProductRef = own.ref;
    }
    const purchaseDate = date(row.purchase_date);
    const opening = status === 'opened' ? { ref: `o${row.id}`, status, statusAt: openedOn.get(row.id) ?? purchaseDate } : null;
    if (opening) openingRefs.set(row.id, opening.ref);
    push({ itemId: item?.id ?? null, ownProductRef, quantity: row.quantity, language: lang.language, variant: null, condition,
      purchaseMinor: price(row.purchase_price === null ? null : row.purchase_price + shipping / row.quantity), purchaseCurrency: 'EUR',
      purchaseDate, folderRef: folderRef(row.portfolio_id), note: note(row.notes, extra), ...opening, ...(sold && { status: sold.status, statusAt: sold.statusAt }) });
  }
  for (const { entry, productId, own, extra } of [...pending, ...heldContent.map(h => ({ ...h, entry: h.row }))]) {
    const ref = openingRefs.get(productId);
    if (ref) { entry.openedFromRef = ref; entry.note = note(own, extra); }
    else entry.note = note(own, [...extra, `aus Öffnung: ${productNames.get(productId)}`]);
  }
  summary.imported.ownProducts = ownProducts.length; summary.imported.folders = folders.length;
  return { plan: { folders, ownProducts, entries, pending: held }, summary };
}
