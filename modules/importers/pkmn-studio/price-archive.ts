import type { ArchiveCardNumbers, ArchiveMapper, ArchiveKeyLookup, ArchiveTarget, PriceArchiveMapping } from '../../../src/core/pricing/archive';
import { loadIdMap, type IdMap } from './id-map';
import { readSealedMapping, type SealedMapping } from '../../games/pokemon/sealed-mapping';
import { numbersAgree } from './number';

// Zuordnung `cm_guide` aus der PKMN-Preishistorie (Spec Umzug §3, Plan A2) für `pnpm import:price-archive --game pokemon
// --source cardmarket`. Andere Quellen werden von dieser Zuordnung gezählt; PPT-USD hat eine eigene Zuordnung (TCG-10).
// Belegt am PKMN-Code (origin/main):
// - Karten: packages/pipeline/src/lib/card-cm-guide-sync.ts schreibt `item_type = 'catalog_card'`, `price_type = 'fair'`,
//   `variant = 'normal'` bzw. `'holo'` (Holo-Tier des Guides), `item_id` = pokemontcg.io-ID.
// - Sealed: packages/pipeline/src/lib/scraper-run-logger.ts (`recordCmGuideSnapshot`) schreibt `item_type = 'catalog'`,
//   `price_type = 'cardmarket'`, ohne `variant`, `item_id` = PKMN-Produktkatalog-ID; ein Punkt je Tag.
// PKMN-`normal` → `trend`, PKMN-`holo` → `trend-holo` (in Packbinder die Reverse-Reihe), Sealed → `trend`. Die Kartenreihe ist in PKMN
// der gebremste Median aus trend/avg30/avg7 (card-price-utils.ts), kein Rohtrend; an der Archivgrenze kann sie springen (dokumentiert,
// nicht geglättet). Ersetzt PKMN den Normal-Wert durch den Holo-Wert (`pickRepresentativeCardPrice`), steht am selben Tag derselbe
// Wert in beiden Reihen: dieser Normal-Punkt wird verworfen (`holo-substitute`). Ohne Holo-Zeile an dem Tag ist der Ersatz nicht
// erkennbar. Karten und Sealed sind getrennte Arten mit eigenen Beobachtungstagen (Entscheid Orchestrator zu Teil 2).
const CARD_FIELDS: Record<string, string> = { normal: 'trend', holo: 'trend-holo' };
const HOLO_SUBSTITUTE = [{ field: 'trend', shadow: 'trend-holo', reason: 'holo-substitute' }] as const;

/** TCG-17: Trifft die Cardmarket-ID einer PKMN-Karte im Katalog nur Karten mit anderer Nummer, trägt PKMN die ID einer anderen Karte;
 * die Zeile wird als `number-mismatch` übersprungen. Ohne PKMN-Nummer, ohne Katalogtreffer oder ohne `cardNumbers` wie bisher. Je
 * Cardmarket-ID, Set und Nummer einmal nachgeschlagen. */
function numberCheck(ids: IdMap, cardNumbers?: ArchiveCardNumbers) {
  const cached = new Map<string, boolean>();
  return (card: string, cm: number): boolean => {
    const print = ids.prints?.get(card); if (print === undefined || !cardNumbers) return true;
    const key = `${cm}\t${print.set}\t${print.number}`; let fits = cached.get(key);
    if (fits === undefined) {
      const numbers = cardNumbers({ source: 'cardmarket', externalId: String(cm) });
      fits = !numbers.length || numbers.some(n => numbersAgree(print, n)); cached.set(key, fits);
    }
    return fits;
  };
}

/** Zuordnung über die Zuordnungsdatei aus U1. Eine Cardmarket-ID, die mehrere PKMN-Karten oder Karte und Produkt zugleich trägt,
 * ist nicht eindeutig und wird übersprungen; Produkte verschiedener Sprachen mit derselben Cardmarket-ID teilen eine Reihe
 * (der Guide kennt keine Sprache). Kein Namensabgleich. */
export function cmGuideMapper(ids: IdMap, cardNumbers?: ArchiveCardNumbers): ArchiveMapper {
  const uses = new Map<number, number>(); const fits = numberCheck(ids, cardNumbers);
  for (const cm of ids.cards.values()) uses.set(cm, (uses.get(cm) ?? 0) + 1);
  for (const cm of new Set([...ids.products.values()].map(p => p.cm))) uses.set(cm, (uses.get(cm) ?? 0) + 1);
  const target = (cm: number | undefined, field: string, group: 'card' | 'sealed') =>
    cm === undefined ? { skip: 'unmapped' } : uses.get(cm)! > 1 ? { skip: 'ambiguous-id' } : { externalId: String(cm), field, group };
  return row => {
    if (row.source !== 'cm_guide') return { skip: 'other-source' };
    if (row.itemType === 'catalog_card') {
      if (row.priceType !== 'fair') return { skip: 'other-price-type' };
      const field = row.variant === null ? undefined : CARD_FIELDS[row.variant];
      if (!field) return { skip: 'other-variant' };
      const cm = ids.cards.get(row.itemId);
      return cm !== undefined && uses.get(cm) === 1 && !fits(row.itemId, cm) ? { skip: 'number-mismatch' } : target(cm, field, 'card');
    }
    if (row.itemType === 'catalog') {
      if (row.priceType !== 'cardmarket') return { skip: 'other-price-type' };
      if (row.variant !== null) return { skip: 'other-variant' };
      const id = /^[1-9]\d{0,15}$/.test(row.itemId) ? Number(row.itemId) : undefined;
      return target(id === undefined ? undefined : ids.products.get(id)?.cm, 'trend', 'sealed');
    }
    return { skip: 'other-item-type' };
  };
}
export function cmGuideArchive(ids: IdMap): PriceArchiveMapping {
  return { gameId: 'pokemon', source: 'cardmarket', mapper: (_lookup, cardNumbers) => cmGuideMapper(ids, cardNumbers), shadows: HOLO_SUBSTITUTE };
}
/** Registriert in `modules/importers/index.ts`; lädt die Zuordnungsdatei erst beim Import. */
export const pkmnCmGuideArchive: PriceArchiveMapping = { gameId: 'pokemon', source: 'cardmarket', mapper: (_lookup, cardNumbers) => cmGuideMapper(loadIdMap(), cardNumbers), shadows: HOLO_SUBSTITUTE };


// Old PPT ledgers collapse Unlimited/1st Edition and can relabel Normal as holo. Do not guess WotC printings.
const WOTC_SETS = new Set(['base1', 'base2', 'base3', 'base4', 'base5', 'base6', 'basep', 'gym1', 'gym2', 'neo1', 'neo2', 'neo3', 'neo4', 'ecard1', 'ecard2', 'ecard3', 'si1', 'bp']);
/** PPT's USD ledger uses tcg_cards.id (usd-ledger.ts), the same legacy ID space as U1. */
export function pptUsdMapper(ids: IdMap, lookup?: ArchiveKeyLookup, cardNumbers?: ArchiveCardNumbers, sealed: SealedMapping[] = []): ArchiveMapper {
  const products = new Map(sealed.flatMap(pair => pair.pptRows.map(id => [String(id),pair] as const)));
  const uses = new Map<number, number>(); const fits = numberCheck(ids, cardNumbers);
  for (const cm of ids.cards.values()) uses.set(cm, (uses.get(cm) ?? 0) + 1);
  const cached = new Map<string, ArchiveTarget>();
  return row => {
    if (row.source !== 'ppt_usd') return { skip: 'other-source' };
    if (row.itemType === 'catalog') {
      if (row.priceType !== 'ppt_history') return {skip:'other-price-type'};
      if (row.variant !== null) return {skip:'other-variant'};
      const pair = products.get(row.itemId);
      if (!pair || !lookup) return {skip:'unmapped-sealed'};
      const hit = lookup({source:'cardmarket',externalId:String(pair.cm),variant:'',field:'marketPrice'});
      if ('skip' in hit) return hit;
      return hit.externalId === `${pair.tcgplayer}:Normal` ? {...hit,group:'sealed'} : {skip:'unmapped-sealed'};
    }
    if (row.itemType !== 'catalog_card_usd') return { skip: 'other-item-type' };
    if (row.priceType !== 'fair') return { skip: 'other-price-type' };
    if (!['normal', 'reverse', 'holo'].includes(row.variant ?? '')) return { skip: 'other-variant' };
    const set = ids.prints?.get(row.itemId)?.set ?? row.itemId.split('-')[0];
    if (WOTC_SETS.has(set)) return { skip: 'wotc-set' };
    const cm = ids.cards.get(row.itemId);
    if (cm === undefined || !lookup) return { skip: 'unmapped' };
    if (uses.get(cm)! > 1) return { skip: 'ambiguous-id' };
    if (!fits(row.itemId, cm)) return { skip: 'number-mismatch' };
    const key = `${cm}\t${row.variant}`; const known = cached.get(key); if (known) return known;
    const hit = lookup({ source: 'cardmarket', externalId: String(cm), variant: row.variant!, field: 'marketPrice' });
    // Observation days differ between the three USD variants; never extend Normal over Holo-only days.
    const target = 'skip' in hit ? hit : { ...hit, group: row.variant! }; cached.set(key, target); return target;
  };
}
export const pkmnPptUsdArchive: PriceArchiveMapping = { gameId: 'pokemon', source: 'tcgcsv', mapper: (lookup, cardNumbers) => pptUsdMapper(loadIdMap(), lookup, cardNumbers, readSealedMapping()) };
