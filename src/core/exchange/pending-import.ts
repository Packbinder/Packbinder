import { eq } from 'drizzle-orm';
import { ulid } from 'ulidx';
import { z } from 'zod';
import type { UserContext } from '../auth/types';
import { normalizeSearch } from '../catalog/records';
import { collectionTransaction } from '../collection/commands';
import { fail, gameManifest, validDate } from '../collection/rules';
import { catalogGame } from '../db/schema/catalog';
import { knownCurrencies } from '../pricing/currency';
import { orderImportKeySchema } from './format';
import { catalogItemsByKey } from './import';
import { addOrderImportKey, insertOrderPending, knownOrderKeys, orderDuplicateEntries, type OrderEntry } from './repo/order-import';

// Bestellungen in „Zu klären“ (Spec Bestellungen §2/§3): Zeilen aus einer Datei, die das Auslesen der Bestellmails erzeugt, kommen mit
// Grund `order` bzw. `order-likely-duplicate` in die Liste „Zu klären“ eines Kontos. Alles in einer BEGIN-IMMEDIATE-Transaktion; eine
// ungültige Zeile bricht den ganzen Lauf ohne Änderung ab, der Probelauf rollt zurück. Die Kennung jeder Position berechnet das
// Auslesen (§1), nicht dieser Kern; jede verarbeitete Kennung bleibt am Konto, auch wenn die Zeile später zugeordnet oder verworfen wird.
export const PENDING_FILE_FORMAT = 'packbinder-pending-orders';
export const PENDING_FILE_MAX_LINES = 5000;
/** Höchstabstand der Kaufdaten, bis zu dem ein Posten mit demselben Produkt „wahrscheinlich schon eingetragen“ heißt (Regel a, Tage). */
const DUPLICATE_DAYS = 7;
/** Höchstabweichung des Stückpreises in derselben Währung, bis zu der derselbe Preis gilt (Regel b, Minor, Datum egal). */
const DUPLICATE_PRICE_MINOR = 1;
/** Höchstzahl der vorhandenen Posten in der Notiz. */
const NOTE_ENTRIES = 3;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => { const d = new Date(`${v}T00:00:00Z`); return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v; });
const optional = (max: number) => z.string().trim().max(max).nullish().transform(v => v || null);
export const pendingFileLineSchema = z.object({
  key: orderImportKeySchema, kind: z.enum(['card', 'sealed']), gameId: z.string().min(1).max(200), name: z.string().trim().min(1).max(200),
  setName: optional(200), number: optional(50), category: optional(60), variant: optional(60), language: optional(20), condition: optional(20),
  quantity: z.number().int().min(1).max(999),
  purchaseMinor: z.number().int().min(0).max(10_000_000).nullable(), purchaseCurrency: z.string().refine(c => knownCurrencies().includes(c)),
  purchaseDate: day, shop: z.string().trim().min(1).max(60), orderNumber: optional(60), position: z.number().int().min(1).max(9999),
  sourceKey: z.object({ source: z.string().min(1).max(60), externalId: z.string().min(1).max(200) }).strict().nullish().transform(v => v ?? null),
  note: z.string().trim().max(250).optional().transform(v => v ?? ''),
}).strict();
export type PendingFileLine = z.input<typeof pendingFileLineSchema>;
export type PendingFile = { lines: z.output<typeof pendingFileLineSchema>[] };
const fileSchema = z.object({ format: z.literal(PENDING_FILE_FORMAT), version: z.literal(1), lines: z.array(z.unknown()).min(1) }).strict();

/** Ungültige Datei oder Zeile: Code, Zeile der Datei (1-basiert, `lines[n-1]`) und Feld, nie ein Inhalt. */
export class PendingFileError extends Error {
  constructor(readonly code: string, readonly line: number | null, readonly field: string | null) { super(code); this.name = 'PendingFileError'; }
}
export type PendingImportCounts = { new: number; likelyDuplicate: number; skippedKey: number; matchedByKey: number };
export type PendingImportResult = { status: 'imported' | 'dry-run'; counts: PendingImportCounts };
class DryRun extends Error { constructor(readonly result: PendingImportResult) { super('dry-run'); } }

/** Prüft die Datei vollständig nach Schema (ohne Datenbank); eine doppelte Kennung ist ungültig. */
export function parsePendingFile(value: unknown): PendingFile {
  const head = fileSchema.safeParse(value);
  if (!head.success) throw new PendingFileError('INVALID_FILE', null, String(head.error.issues[0]?.path[0] ?? 'file'));
  if (head.data.lines.length > PENDING_FILE_MAX_LINES) throw new PendingFileError('TOO_MANY_LINES', null, 'lines');
  const keys = new Set<string>();
  const lines = head.data.lines.map((raw, index) => {
    const parsed = pendingFileLineSchema.safeParse(raw);
    if (!parsed.success) throw new PendingFileError('INVALID_FILE', index + 1, String(parsed.error.issues[0]?.path[0] ?? 'line'));
    if (keys.has(parsed.data.key)) throw new PendingFileError('DUPLICATE_KEY', index + 1, 'key');
    keys.add(parsed.data.key); return parsed.data;
  });
  return { lines };
}

/** Normierter Name für den Dublettenvergleich ohne Objekt: ohne Akzente, Klein, Satzzeichen und Leerraum zusammengefasst. */
const nameKey = (name: string) => normalizeSearch(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const dayNumber = (value: string) => Date.parse(`${value}T00:00:00Z`) / 86_400_000;
const germanDate = (value: string) => value.split('-').reverse().join('.');
const STATUS_NOTE: Record<OrderEntry['status'], string> = { active: '', opened: ' (geöffnet)', sold: ' (verkauft)', ordered: ' (bestellt)' };
const CURRENCY_SIGN: Record<string, string> = { EUR: '€', USD: '$' };
const amount = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Vorhandener Posten in der Notiz: „2× am 12.03.2026 zu 89,90 €“, „1× ohne Datum ohne Preis (verkauft)“. */
const describeEntry = (e: OrderEntry) => `${e.quantity}× ${e.purchaseDate ? `am ${germanDate(e.purchaseDate)}` : 'ohne Datum'} `
  + `${e.purchaseMinor === null ? 'ohne Preis' : `zu ${amount.format(e.purchaseMinor / 100)} ${CURRENCY_SIGN[e.purchaseCurrency] ?? e.purchaseCurrency}`}${STATUS_NOTE[e.status]}`;

type DuplicateEntry = OrderEntry & { day: number | null; rank: number };
/**
 * Vorhandene Posten des Kontos für `duplicateCheck`, einmal je Lauf geladen und nach Produkt gruppiert (Objekt bzw. Spiel und normierter
 * Name), mit Tageszahl und Rang der ID vorab (Security-Check TCG-5: sonst filterte und sortierte jede Zeile alle Posten).
 */
export type DuplicateEntries = { byItem: Map<string, DuplicateEntry[]>; byName: Map<string, DuplicateEntry[]> };
const nameGroup = (gameId: string, name: string) => `${gameId}\u0000${name}`;
export const duplicateEntries = (ctx: UserContext): DuplicateEntries => {
  const all: DuplicateEntry[] = orderDuplicateEntries(ctx).map(e => ({ ...e, day: e.purchaseDate === null ? null : dayNumber(e.purchaseDate), rank: 0 }));
  [...all].sort((x, y) => x.id.localeCompare(y.id)).forEach((e, i) => { e.rank = i; });
  const byItem = new Map<string, DuplicateEntry[]>(); const byName = new Map<string, DuplicateEntry[]>();
  const add = (map: Map<string, DuplicateEntry[]>, key: string, e: DuplicateEntry) => { const list = map.get(key); if (list) list.push(e); else map.set(key, [e]); };
  for (const e of all) {
    if (e.itemId) add(byItem, e.itemId, e);
    if (e.gameId !== null) for (const key of new Set(e.names.map(nameKey))) add(byName, nameGroup(e.gameId, key), e);
  }
  return { byItem, byName };
};
/**
 * Dublettenprüfung einer neuen Zeile (Spec Bestellungen §2, auch für CSV): Ein Posten des Kontos mit demselben Produkt (Objekt bzw. ohne
 * Objekt gleicher normierter Name im selben Spiel) macht sie „wahrscheinlich schon eingetragen“ (`near`), wenn (a) sein Kaufdatum höchstens
 * 7 Tage entfernt ist oder (b) sein Stückpreis in derselben Währung auf ±1 Minor gleich ist, egal welches Datum. `hint` nennt bei demselben
 * Produkt immer bis zu drei solcher Posten.
 */
export function duplicateCheck(entries: DuplicateEntries, l: { itemId: string | null; gameId: string; name: string; purchaseDate: string | null; purchaseMinor: number | null; purchaseCurrency: string }): { near: boolean; hint: string | null } {
  const lineDay = l.purchaseDate === null ? null : dayNumber(l.purchaseDate);
  const distance = (e: DuplicateEntry) => e.day === null || lineDay === null ? Infinity : Math.abs(e.day - lineDay);
  const samePrice = (e: OrderEntry) => l.purchaseMinor !== null && e.purchaseMinor !== null && e.purchaseCurrency === l.purchaseCurrency
    && Math.abs(e.purchaseMinor - l.purchaseMinor) <= DUPLICATE_PRICE_MINOR;
  const likely = (e: DuplicateEntry) => distance(e) <= DUPLICATE_DAYS || samePrice(e);
  // Treffer zuerst, dann das nächste Kaufdatum (ohne Datum zuletzt), dann die ID; die besten drei in einem Durchlauf.
  const same = (l.itemId ? entries.byItem.get(l.itemId) : entries.byName.get(nameGroup(l.gameId, nameKey(l.name)))) ?? [];
  type Scored = { e: DuplicateEntry; likely: boolean; distance: number };
  const before = (x: Scored, y: Scored) => (Number(y.likely) - Number(x.likely) || (x.distance - y.distance || 0) || x.e.rank - y.e.rank) < 0;
  const best: Scored[] = []; let near = false;
  for (const e of same) {
    const scored = { e, likely: likely(e), distance: distance(e) }; if (scored.likely) near = true;
    if (best.length === NOTE_ENTRIES && !before(scored, best[NOTE_ENTRIES - 1])) continue;
    let i = Math.min(best.length, NOTE_ENTRIES - 1); best[i] = scored;
    for (; i > 0 && before(best[i], best[i - 1]); i--) [best[i - 1], best[i]] = [best[i], best[i - 1]];
  }
  return { near, hint: best.length ? `Schon im Bestand: ${best.map(b => describeEntry(b.e)).join('; ')}` : null };
}

/** Fehler einer Prüfung gegen die Instanz der Zeile `index` zuordnen (bricht die Transaktion ab). */
function atLine(index: number, field: string, check: () => void): void {
  try { check(); } catch (error) {
    const code = (error as { body?: { code?: string } }).body?.code;
    throw new PendingFileError(code ?? 'INVALID_FILE', index + 1, field);
  }
}

/**
 * Schreibt die Zeilen in die Liste „Zu klären“ des Kontos aus `ctx`. Eine schon verarbeitete Kennung wird übersprungen; ein eindeutiger
 * Treffer über den Quell-Schlüssel füllt `item_id` (die Zeile bleibt zum Bestätigen). Ein Posten des Kontos (aktiv, geöffnet, verkauft, bestellt)
 * mit demselben Produkt macht die Zeile „wahrscheinlich schon eingetragen“ (`duplicateCheck`); sie wird trotzdem angelegt.
 */
export async function importPendingOrders(ctx: UserContext, file: PendingFile, opts: { dryRun?: boolean; now?: Date } = {}): Promise<PendingImportResult> {
  const now = opts.now ?? new Date();
  try {
    return collectionTransaction(ctx, scoped => {
      const db = scoped.db!;
      const enabled = new Set(db.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id));
      file.lines.forEach((l, index) => {
        atLine(index, 'gameId', () => { gameManifest(l.gameId); if (!enabled.has(l.gameId)) fail('UNKNOWN_GAME'); });
        // Nur Quellen des Spiels; der Code erreicht nie die Oberfläche, darum kein `fail`.
        if (l.sourceKey && !Object.hasOwn(gameManifest(l.gameId).sources, l.sourceKey.source)) throw new PendingFileError('UNKNOWN_SOURCE', index + 1, 'sourceKey');
        atLine(index, 'purchaseDate', () => validDate(l.purchaseDate, now));
      });
      const known = new Set(knownOrderKeys(scoped, file.lines.map(l => l.key)));
      const entries = duplicateEntries(scoped);
      const counts: PendingImportCounts = { new: 0, likelyDuplicate: 0, skippedKey: 0, matchedByKey: 0 };
      const createdAt = now.toISOString();
      for (const l of file.lines) {
        if (known.has(l.key)) { counts.skippedKey++; continue; }
        const matches = l.sourceKey ? catalogItemsByKey(db, { gameId: l.gameId, kind: l.kind, source: l.sourceKey.source, externalId: l.sourceKey.externalId }) : [];
        const itemId = matches.length === 1 ? matches[0].id : null;
        const { near, hint } = duplicateCheck(entries, { itemId, gameId: l.gameId, name: l.name, purchaseDate: l.purchaseDate, purchaseMinor: l.purchaseMinor, purchaseCurrency: l.purchaseCurrency });
        const order = `${['Bestellung', l.shop, l.orderNumber].filter(Boolean).join(' ')} #${l.position}`;
        insertOrderPending(scoped, { id: ulid(), userId: scoped.userId, reason: near ? 'order-likely-duplicate' : 'order', kind: l.kind, gameId: l.gameId, name: l.name,
          setName: l.setName, number: l.number, category: l.category, variant: l.variant, language: l.language, condition: l.condition, quantity: l.quantity,
          purchaseMinor: l.purchaseMinor, purchaseCurrency: l.purchaseCurrency, purchaseDate: l.purchaseDate, folderId: null,
          note: [order, l.note || null, hint].filter(Boolean).join('; ').slice(0, 500), status: 'active', statusAt: null, openedFromEntryId: null, itemId, createdAt });
        addOrderImportKey(scoped, l.key, createdAt);
        counts.new++; if (near) counts.likelyDuplicate++; if (itemId) counts.matchedByKey++;
      }
      if (opts.dryRun) throw new DryRun({ status: 'dry-run', counts });
      return { status: 'imported' as const, counts };
    });
  } catch (error) {
    if (error instanceof DryRun) return error.result;
    throw error;
  }
}
