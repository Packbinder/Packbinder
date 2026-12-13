import type { UserContext } from '../auth/types';
import { marketUnitsAtSync } from '../pricing/value';
import { fail, MAX_OPENING_DEPTH as MAX_DEPTH } from './rules';
import * as store from './repo/store';
import type { Entry } from './types';

/** Ergebnis einer Verteilung (Spec Öffnen §2), in der Kaufpreiswährung des geöffneten Postens. */
export type Distribution = {
  openingId: string; currency: string;
  /** Einstand der geöffneten Stücke (Kaufpreis je Stück × Stück); `null`: unbekannt, der Inhalt bekommt keinen Kaufpreis. */
  costMinor: number | null;
  /** Von Hand gesetzte Preise und eingefrorene Einstände verkaufter Posten am Inhalt in dieser Währung; sie bleiben und werden abgezogen. */
  manualMinor: number;
  /** Auf die übrigen Stücke verteilt. */
  distributedMinor: number;
  /** Von Hand gesetzte Preise liegen über dem Einstand: die übrigen Stücke bekommen 0 (Hinweis an der Öffnung). */
  manualExceeds: boolean;
  /** Nicht verteilbarer Rest: noch kein Inhalt ohne Preis von Hand („später weiter erfassen“). */
  unassignedMinor: number;
  /** Verteilungen geöffneter Inhalts-Posten (rekursiv bis zu den Blättern). */
  nested: Distribution[];
};

const MAX_PIECE_MINOR = 10_000_000;
// Rundungszwillinge: gleiche Merkmale außer Menge und Kaufpreis. Nur aktive Posten ohne Preis von Hand werden wieder zusammengeführt.
const twinKey = (r: Entry) => JSON.stringify([r.itemId, r.ownProductId, r.viaOwnProductId, r.language, r.variant, r.condition, r.folderId, r.purchaseCurrency, r.purchaseDate, r.note, r.gradeCompany, r.gradeLabel, r.gradeCert]);

/** Führt Rundungszwillinge im Inhalt einer Öffnung zusammen, damit wiederholtes Verteilen nicht immer weiter teilt. */
function recombine(ctx: UserContext, openingId: string, keep: string | undefined): Entry[] {
  const groups = new Map<string, Entry[]>();
  for (const row of store.openingContent(ctx, openingId)) if (row.status === 'active' && !row.purchaseManual) {
    const key = twinKey(row); groups.set(key, [...groups.get(key) ?? [], row]);
  }
  for (const rows of groups.values()) {
    if (rows.length < 2 || rows.reduce((sum, r) => sum + r.quantity, 0) > 10000) continue;
    const kept = rows.find(r => r.id === keep) ?? rows[0];
    store.mergeEntries(ctx, kept.id, rows.filter(r => r !== kept).map(r => r.id));
  }
  return store.openingContent(ctx, openingId);
}

type FixedOpts = { initial?: boolean; fresh?: string };
// Verkaufter Inhalt behält seinen Einstand eingefroren und zählt wie ein Preis von Hand (Spec Verkaufen §1): nie neu verteilt, nie geteilt.
// Ausnahme `initial`: die erste Verteilung eines Konto-Imports gibt auch verkauftem Inhalt seinen Anteil (Spec Öffnen §4); ebenso `fresh`.
const isFixed = (r: Entry, opts: FixedOpts) => r.purchaseManual || (r.status === 'sold' && !opts.initial && r.id !== opts.fresh);

/**
 * Feste Einstände (Preise von Hand, eingefrorene Verkäufe) in `currency` unter einer geöffneten Zeile, so wie ihre eigene Verteilung sie
 * abzieht: ein fester Posten zählt mit seinem Preis, geöffneter Inhalt ohne festen Preis mit dem, was unter ihm fest ist. Sie gehen vor
 * der Verteilung oben ab und kommen zum Anteil der Zeile hinzu (Codeprüfung 02.11.2026: auch Preise von Hand, nicht nur Verkäufe).
 */
function fixedBelow(ctx: UserContext, openingId: string, currency: string, opts: FixedOpts, depth: number): number {
  if (depth > MAX_DEPTH) fail('OPENING_TOO_DEEP');
  return store.openingContent(ctx, openingId).reduce((sum, r) => sum
    + (isFixed(r, opts) ? (r.purchaseCurrency === currency && r.purchaseMinor !== null ? r.purchaseMinor * r.quantity : 0)
      : r.status === 'opened' ? fixedBelow(ctx, r.id, currency, opts, depth + 1) : 0), 0);
}

/** Feste Einstände einer Öffnung in ihrer Währung, ganz wie ihre Verteilung sie abzieht (Hinweis „über dem Einstand“ der Ansicht). */
export const fixedInOpening = (ctx: UserContext, openingId: string, currency: string): number => fixedBelow(ctx, openingId, currency, {}, 0);

function setPrice(ctx: UserContext, row: Entry, purchaseMinor: number | null, purchaseCurrency: string): void {
  if (purchaseMinor !== null && purchaseMinor > MAX_PIECE_MINOR) fail('INVALID_PRICE');
  if (row.purchaseMinor !== purchaseMinor || row.purchaseCurrency !== purchaseCurrency) store.changeEntry(ctx, row.id, { purchaseMinor, purchaseCurrency });
}

/**
 * Verteilt den Einstand einer eigenen Öffnung auf ihren Inhalt (Spec Öffnen §2), innerhalb der Transaktion des Aufrufers:
 * Gewicht je Stück = Marktwert am Tag der Öffnung über den Preisweg des Bestandswerts; ohne Preis das Gewicht des Durchschnitts der
 * Stücke mit Preis, ohne jeden Preis gleichmäßig. Ganze Cent je Stück nach größtem Rest (Gleichstand: größeres Gewicht, dann Anlage),
 * ein Posten wird für den Rest geteilt. Geöffneter Inhalt wird nie geteilt: er bekommt seinen genauen Anteil (auch ungerade Cent),
 * speichert davon den abgerundeten Stückpreis und reicht den ganzen Anteil an seinen Inhalt weiter, so bleibt die Summe der Blätter exakt.
 * Preise von Hand bleiben und werden abgezogen. Feste Einstände (Preise von Hand, eingefrorene Verkäufe) tiefer unter geöffneten
 * Inhalts-Posten gehen vor der Verteilung ab und kommen zu deren Anteil hinzu, so zählt kein fester Preis im Unterbaum doppelt. `keep`: dieser Posten bleibt beim
 * Zusammenführen erhalten; `amount`: Anteil von oben statt Kaufpreis × Stück (`null`: unbekannt); `initial`: erste Verteilung eines
 * Konto-Imports; `fresh`: dieser gerade als verkauft angelegte Posten bekommt einmal seinen Anteil (Liste „Zu klären“). Außerhalb dieser
 * Datei nur über `distributeTree`, damit jede Verteilung oben beginnt.
 */
export function distributeSync(ctx: UserContext, openingId: string, opts: { keep?: string; amount?: number | null; initial?: boolean; fresh?: string } = {}, depth = 0): Distribution {
  if (depth > MAX_DEPTH) fail('OPENING_TOO_DEEP');
  const opening = store.entry(ctx, openingId); if (!opening) fail('NOT_FOUND');
  if (opening.status !== 'opened') fail('NOT_OPENED');
  const currency = opening.purchaseCurrency;
  const content = recombine(ctx, openingId, opts.keep);
  const fixed = (r: Entry) => isFixed(r, opts);
  const auto = content.filter(r => !fixed(r));
  const manualMinor = content.filter(r => fixed(r) && r.purchaseCurrency === currency && r.purchaseMinor !== null).reduce((sum, r) => sum + r.purchaseMinor! * r.quantity, 0);
  const costMinor = opts.amount !== undefined ? opts.amount : opening.purchaseMinor === null ? null : opening.purchaseMinor * opening.quantity;
  // Feste Einstände unter geöffnetem Inhalt: je Zeile vorweg reserviert.
  const reserved = new Map(auto.filter(r => r.status === 'opened').map(r => [r.id, fixedBelow(ctx, r.id, currency, opts, depth + 1)]));
  const reservedMinor = [...reserved.values()].reduce((sum, v) => sum + v, 0);
  const shares = new Map<string, number | null>();
  // Der Hinweis zählt auch feste Preise tiefer im Baum (Gegenlesen PR #78).
  const result: Distribution = { openingId, currency, costMinor, manualMinor, distributedMinor: 0, manualExceeds: costMinor !== null && manualMinor + reservedMinor > costMinor, unassignedMinor: 0, nested: [] };
  if (costMinor === null) for (const row of auto) { setPrice(ctx, row, null, currency); shares.set(row.id, null); }
  else if (!auto.length) result.unassignedMinor = Math.max(0, costMinor - manualMinor);
  else {
    const amount = BigInt(Math.max(0, costMinor - manualMinor - reservedMinor));
    const units = marketUnitsAtSync(ctx, opening.statusAt ?? opening.updatedAt.slice(0, 10), currency, auto);
    const pricedPieces = auto.reduce((sum, r, i) => sum + (units[i] === null ? 0 : r.quantity), 0);
    const pricedValue = auto.reduce((sum, r, i) => sum + (units[i] === null ? 0n : BigInt(units[i]!) * BigInt(r.quantity)), 0n);
    // Ersatzgewicht ohne Preis = Durchschnitt der Stücke mit Preis; ganzzahlig mit allen Gewichten × Stücke mit Preis.
    const weights = pricedPieces === 0 || pricedValue === 0n ? auto.map(() => 1n) : units.map(u => (u === null ? pricedValue : BigInt(u) * BigInt(pricedPieces)));
    const total = auto.reduce((sum, r, i) => sum + weights[i] * BigInt(r.quantity), 0n);
    const base = weights.map(w => (amount * w) / total); const rest = weights.map(w => (amount * w) % total);
    let left = amount - auto.reduce((sum, r, i) => sum + base[i] * BigInt(r.quantity), 0n);
    const order = auto.map((_, i) => i).sort((i, j) => (rest[j] > rest[i] ? 1 : rest[j] < rest[i] ? -1 : weights[j] > weights[i] ? 1 : weights[j] < weights[i] ? -1 : i - j));
    const extra = auto.map(() => 0n);
    for (const i of order) {
      if (left === 0n) break;
      const pieces = BigInt(auto[i].quantity);
      extra[i] = left < pieces ? left : pieces; left -= extra[i];
    }
    result.distributedMinor = Number(amount - left); result.unassignedMinor = Number(left);
    auto.forEach((row, i) => {
      const unit = Number(base[i]); const up = Number(extra[i]);
      if (row.status === 'opened') { const share = unit * row.quantity + up + reserved.get(row.id)!; shares.set(row.id, share); setPrice(ctx, row, Math.floor(share / row.quantity), currency); return; }
      if (up === 0 || up === row.quantity) { setPrice(ctx, row, unit + (up ? 1 : 0), currency); return; }
      setPrice(ctx, row, unit, currency);
      store.splitEntry(ctx, row.id, up, { purchaseMinor: unit + 1, purchaseCurrency: currency });
    });
  }
  for (const row of store.openingContent(ctx, openingId)) if (row.status === 'opened') {
    result.nested.push(distributeSync(ctx, row.id, { keep: opts.keep, initial: opts.initial, fresh: opts.fresh, ...(shares.has(row.id) && { amount: shares.get(row.id)! }) }, depth + 1));
  }
  return result;
}

/** Oberste Öffnung über `entryId` (oder der Posten selbst): dort beginnt jede Verteilung, damit Anteile genau nach unten fließen. */
function rootOf(ctx: UserContext, entryId: string): Entry | undefined {
  let row = store.entry(ctx, entryId);
  for (let depth = 0; row?.openedFromEntryId && depth <= MAX_DEPTH; depth++) row = store.entry(ctx, row.openedFromEntryId) ?? row;
  return row;
}
/** Verteilt den ganzen Baum, zu dem `entryId` gehört, von der obersten Öffnung an neu; ohne geöffnete Wurzel nichts. */
export function distributeTree(ctx: UserContext, entryId: string, opts: { keep?: string; fresh?: string } = {}): Distribution | null {
  const root = rootOf(ctx, entryId);
  return root?.status === 'opened' ? distributeSync(ctx, root.id, opts) : null;
}

/** Nach einer Änderung an `row` den Baum neu verteilen, zu dem sie gehört (Eltern-Öffnung oder sie selbst). */
export function redistributeAfterChange(ctx: UserContext, row: Pick<Entry, 'id' | 'status' | 'openedFromEntryId'>): void {
  distributeTree(ctx, row.openedFromEntryId ?? row.id, { keep: row.id });
}
