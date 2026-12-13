import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import { numbersAgree } from './number';

// Zuordnungsdatei (Spec Umzug §2.2, Plan U1; Nachtrag Abgleich §1): ausschließlich IDs und Nummern aus dem PKMN-Katalog, keine Namen,
// Preise oder Nutzerdaten. pokemontcg.io-ID → Cardmarket-`idProduct` (falls bekannt), pokemontcg.io-Set-ID und Nummer; gelernte Sets
// PKMN-Set-ID → Packbinder-Set-IDs (Menge, Entscheid Orchestrator 29.10.2026); PKMN-Produktkatalog-ID → Cardmarket-`idProduct` und Sprache.
const setId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,31}$/);
const cardLine = z.object({ card: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._!?-]{0,63}$/), cm: z.number().int().positive().optional(),
  set: setId.optional(), number: z.string().regex(/^[A-Za-z0-9!?%/.-]{1,20}$/).optional() }).strict()
  .refine(l => (l.set === undefined) === (l.number === undefined) && (l.cm !== undefined || l.set !== undefined), 'Cardmarket-ID oder Set und Nummer');
const setLine = z.object({ pkmnSet: setId, sets: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)).min(1) }).strict()
  .refine(l => new Set(l.sets).size === l.sets.length, 'doppelte Packbinder-Set-ID');
const productLine = z.object({ product: z.number().int().positive(), cm: z.number().int().positive(), lang: z.string().regex(/^[A-Z]{2}$/) }).strict();
export type CardMapLine = z.input<typeof cardLine>;
/** Erfüllt eine Kartenzeile das Schema (nur IDs und Nummern)? Für das Skript, das Zeilen außerhalb des Schemas zählt statt abzubrechen. */
export const validCardLine = (line: CardMapLine) => cardLine.safeParse(line).success;
export type SetMapLine = z.infer<typeof setLine>;
export type ProductMapLine = z.infer<typeof productLine>;
/** `cards`: Cardmarket-ID je Karte; `prints`: Set und Nummer je Karte; `sets`: gelernte Packbinder-Set-IDs je PKMN-Set. */
export type IdMap = { cards: Map<string, number>; prints?: Map<string, { set: string; number: string }>; sets?: Map<string, string[]>;
  products: Map<number, { cm: number; lang: string }> };

// Neben dieser Datei im Checkout und neben dem gebündelten Befehl (`pnpm build:import` kopiert sie nach dist/import/).
export const ID_MAP_FILE = join(dirname(fileURLToPath(import.meta.url)), 'id-map.jsonl.gz');

const byText = <T>(key: (v: T) => string) => (a: T, b: T) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
const cardText = (l: z.infer<typeof cardLine>) => JSON.stringify({ card: l.card, ...(l.cm !== undefined && { cm: l.cm }), ...(l.set !== undefined && { set: l.set, number: l.number }) });
/** Baut die Datei sortiert und Byte für Byte reproduzierbar; doppelte IDs sind ein Fehler. */
export function buildIdMap(cards: CardMapLine[], products: ProductMapLine[], sets: SetMapLine[] = []): Buffer {
  const c = cards.map(line => cardLine.parse(line)).sort(byText(l => l.card));
  const s = sets.map(line => setLine.parse(line)).map(l => ({ ...l, sets: [...l.sets].sort() })).sort(byText(l => l.pkmnSet));
  const p = products.map(line => productLine.parse(line)).sort((a, b) => a.product - b.product);
  for (let i = 1; i < c.length; i++) if (c[i].card === c[i - 1].card) throw new Error('doppelte Karten-ID in der Zuordnung');
  for (let i = 1; i < s.length; i++) if (s[i].pkmnSet === s[i - 1].pkmnSet) throw new Error('doppelte Set-ID in der Zuordnung');
  for (let i = 1; i < p.length; i++) if (p[i].product === p[i - 1].product) throw new Error('doppelte Produkt-ID in der Zuordnung');
  const text = [...c.map(cardText), ...s.map(l => JSON.stringify({ pkmnSet: l.pkmnSet, sets: l.sets })),
    ...p.map(l => JSON.stringify({ product: l.product, cm: l.cm, lang: l.lang }))].join('\n') + '\n';
  return gzipSync(text, { level: 9 });
}
/** Liest und prüft die Datei: genau dieses Schema, Karten vor Sets vor Produkten, je Abschnitt sortiert und eindeutig. */
export function parseIdMap(buffer: Buffer): IdMap {
  const map = { cards: new Map(), prints: new Map(), sets: new Map(), products: new Map() } satisfies Required<IdMap>;
  let section = 0; let lastCard: string | null = null; let lastSet: string | null = null; let lastProduct = 0;
  const order = (next: number) => { if (next < section) throw new Error('Zuordnung nicht sortiert'); section = next; };
  for (const raw of gunzipSync(buffer).toString('utf8').split('\n')) {
    if (!raw) continue;
    const value: unknown = JSON.parse(raw);
    if (typeof value === 'object' && value && 'card' in value) {
      order(0); const line = cardLine.parse(value);
      if (lastCard !== null && line.card <= lastCard) throw new Error('Zuordnung nicht sortiert');
      if (line.cm !== undefined) map.cards.set(line.card, line.cm);
      if (line.set !== undefined) map.prints.set(line.card, { set: line.set, number: line.number! });
      lastCard = line.card;
    } else if (typeof value === 'object' && value && 'pkmnSet' in value) {
      order(1); const line = setLine.parse(value);
      if (lastSet !== null && line.pkmnSet <= lastSet) throw new Error('Zuordnung nicht sortiert');
      if (line.sets.some((v, i) => i > 0 && v <= line.sets[i - 1])) throw new Error('Zuordnung nicht sortiert');
      map.sets.set(line.pkmnSet, line.sets); lastSet = line.pkmnSet;
    } else {
      order(2); const line = productLine.parse(value);
      if (line.product <= lastProduct) throw new Error('Zuordnung nicht sortiert');
      map.products.set(line.product, { cm: line.cm, lang: line.lang }); lastProduct = line.product;
    }
  }
  return map;
}
export function loadIdMap(file = ID_MAP_FILE): IdMap { return parseIdMap(readFileSync(file)); }

/**
 * Gelernte Set-Zuordnung (Nachtrag Abgleich §1, Entscheid Orchestrator 29.10.2026): je PKMN-Set die Menge der Packbinder-Sets, in denen
 * seine über die Cardmarket-ID eindeutig getroffenen Karten liegen (Untersets wie Gallery oder Promos teilen sich ein PKMN-Set). `lookup`
 * liefert die Katalogtreffer einer Cardmarket-ID mit Set-ID (nach Alias-Auflösung) und Nummer; es zählen nur Treffer mit passender
 * Nummer (`numbersAgree`, TCG-17), mehrdeutige Schlüssel und Treffer ohne Set zählen nicht.
 */
export function learnSets(cards: CardMapLine[], lookup: (cm: number) => { setId?: string | null; number?: string | null }[]): SetMapLine[] {
  const seen = new Map<string, Set<string>>();
  for (const card of cards) {
    if (card.cm === undefined || card.set === undefined) continue;
    const hits = lookup(card.cm).filter(hit => numbersAgree({ set: card.set!, number: card.number! }, hit.number)); if (hits.length !== 1 || !hits[0].setId) continue;
    const sets = seen.get(card.set) ?? new Set(); sets.add(hits[0].setId); seen.set(card.set, sets);
  }
  return [...seen].map(([pkmnSet, sets]) => ({ pkmnSet, sets: [...sets].sort() })).sort(byText(l => l.pkmnSet));
}
