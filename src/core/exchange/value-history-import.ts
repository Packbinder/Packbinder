import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { UserContext } from '../auth/types';
import { collectionTransaction } from '../collection/commands';
import { collectionConfig, fail, gameManifest, validDate } from '../collection/rules';
import { catalogGame } from '../db/schema/catalog';
import type { collectionSnapshot } from '../db/schema/pricing';
import { IMPORTED_SOURCE } from '../pricing/imported';
import { insertImportedSnapshots, snapshotDayState } from '../pricing/repo/snapshots';

// Wertverlauf einmalig übernehmen (Spec Karten §3): je Tag Wert und Stückzahl für Karten und Sealed und der Einstand gesamt, Beträge in Minor,
// EUR, ein Spiel je Datei. Der Kern kennt keine Herkunft; die Datei erzeugt der Auszug außerhalb des Repos. Alles in einer
// BEGIN-IMMEDIATE-Transaktion; eine ungültige Zeile bricht ohne Änderung ab, der Probelauf rollt zurück. Bestehende Tage bleiben,
// geschrieben wird nur vor dem ersten eigenen Tagesstand des Kontos, als `origin = restored` mit der reservierten Quelle `imported`.
export const VALUE_HISTORY_FORMAT = 'packbinder-value-history';
export const VALUE_HISTORY_MAX_DAYS = 3000;
const minor = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => { const d = new Date(`${v}T00:00:00Z`); return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v; });
// Ein Wert ohne Stück erschiene als „kein Wert“ (`snapshotSeries`): darum ungültig.
const part = z.object({ valueMinor: minor, pieces: minor }).strict().refine(p => p.valueMinor === 0 || p.pieces > 0);
const lineSchema = z.object({ day, cards: part, sealed: part, costMinor: minor.nullable() }).strict();
const fileSchema = z.object({ format: z.literal(VALUE_HISTORY_FORMAT), version: z.literal(1), gameId: z.string().min(1).max(200), currency: z.literal('EUR'),
  days: z.array(z.unknown()).min(1) }).strict();
export type ValueHistoryLine = z.output<typeof lineSchema>;
export type ValueHistoryFile = { gameId: string; days: ValueHistoryLine[] };
type Part = z.output<typeof part>;

/** Ungültige Datei oder Zeile: Code, Zeile (1-basiert, `days[n-1]`) und Feld, nie ein Betrag. */
export class ValueHistoryFileError extends Error {
  constructor(readonly code: string, readonly line: number | null, readonly field: string | null) { super(code); this.name = 'ValueHistoryFileError'; }
}
/** `days` in der Datei, `new` geschriebene Tage mit `rows` Zeilen, `existing` schon vorhanden, `later` am oder nach dem ersten eigenen Tag, `empty` ohne Wert und Stück. */
export type ValueHistoryCounts = { days: number; new: number; rows: number; existing: number; later: number; empty: number };
export type ValueHistoryResult = { status: 'imported' | 'dry-run'; counts: ValueHistoryCounts };
class DryRun extends Error { constructor(readonly result: ValueHistoryResult) { super('dry-run'); } }

const field = (issue: z.core.$ZodIssue | undefined, fallback: string) =>
  String(issue?.path[0] ?? (issue && 'keys' in issue && Array.isArray(issue.keys) ? issue.keys[0] : undefined) ?? fallback);

/** Prüft die Datei vollständig nach Schema (ohne Datenbank); ein doppelter Tag ist ungültig. */
export function parseValueHistoryFile(value: unknown): ValueHistoryFile {
  const head = fileSchema.safeParse(value);
  if (!head.success) throw new ValueHistoryFileError('INVALID_FILE', null, field(head.error.issues[0], 'file'));
  if (head.data.days.length > VALUE_HISTORY_MAX_DAYS) throw new ValueHistoryFileError('TOO_MANY_DAYS', null, 'days');
  const seen = new Set<string>();
  const days = head.data.days.map((raw, index) => {
    const parsed = lineSchema.safeParse(raw);
    if (!parsed.success) throw new ValueHistoryFileError('INVALID_FILE', index + 1, field(parsed.error.issues[0], 'line'));
    if (seen.has(parsed.data.day)) throw new ValueHistoryFileError('DUPLICATE_DAY', index + 1, 'day');
    seen.add(parsed.data.day); return parsed.data;
  });
  return { gameId: head.data.gameId, days };
}

/**
 * Einstand eines Tages auf Karten und Sealed (Spec Karten §3): nach dem Wertanteil, Rundungsrest auf Karten; bei Wertsumme 0 nach
 * Stückzahl, fehlen auch die, ganz auf Karten. Die Summe bleibt exakt.
 */
export function splitCost(cost: number, cards: Part, sealed: Part): { card: number; sealed: number } {
  const [own, total] = cards.valueMinor + sealed.valueMinor > 0 ? [sealed.valueMinor, cards.valueMinor + sealed.valueMinor]
    : cards.pieces + sealed.pieces > 0 ? [sealed.pieces, cards.pieces + sealed.pieces] : [0, 1];
  const share = Number(BigInt(cost) * BigInt(own) / BigInt(total));
  return { card: cost - share, sealed: share };
}

/** Prüfung gegen die Instanz der Zeile `index` (bricht die Transaktion ab). */
function atLine(index: number | null, name: string, check: () => void): void {
  try { check(); } catch (error) {
    const code = (error as { body?: { code?: string } }).body?.code;
    throw new ValueHistoryFileError(code ?? 'INVALID_FILE', index === null ? null : index + 1, name);
  }
}

/** Schreibt den Wertverlauf ins Konto aus `ctx`; Ausgabe nur Anzahlen. */
export async function importValueHistory(ctx: UserContext, file: ValueHistoryFile, opts: { dryRun?: boolean; now?: Date; timezone?: string } = {}): Promise<ValueHistoryResult> {
  const now = opts.now ?? new Date(); const timezone = opts.timezone ?? collectionConfig().timezone;
  try {
    return collectionTransaction(ctx, scoped => {
      atLine(null, 'gameId', () => { gameManifest(file.gameId); if (!scoped.db!.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.id, file.gameId)).get()?.id) fail('UNKNOWN_GAME'); });
      file.days.forEach((line, index) => atLine(index, 'day', () => validDate(line.day, now)));
      const { days, firstOwn } = snapshotDayState(scoped);
      const counts: ValueHistoryCounts = { days: file.days.length, new: 0, rows: 0, existing: 0, later: 0, empty: 0 };
      const recordedAt = now.toISOString(); const rows: Omit<typeof collectionSnapshot.$inferInsert, 'userId'>[] = [];
      for (const line of file.days) {
        const parts = ([['card', line.cards], ['sealed', line.sealed]] as const).filter(([, p]) => p.valueMinor > 0 || p.pieces > 0);
        if (!parts.length) { counts.empty++; continue; }
        if (days.has(line.day)) { counts.existing++; continue; }
        if (firstOwn !== null && line.day >= firstOwn) { counts.later++; continue; }
        const cost = line.costMinor === null ? null : splitCost(line.costMinor, line.cards, line.sealed);
        for (const [kind, p] of parts) {
          const costMinor = cost ? cost[kind] : 0;
          rows.push({ day: line.day, gameId: file.gameId, kind, purchaseFallbackMinor: 0, costMinor, costPieces: cost ? p.pieces : null, pieces: p.pieces, piecesWithoutValue: 0,
            sources: { [IMPORTED_SOURCE]: { market_minor: p.valueMinor, pieces: p.pieces, purchase_minor: costMinor, pieces_without_purchase: cost ? 0 : p.pieces } },
            priceDay: null, recordedAt, origin: 'restored', timezone, hint: [], currencies: null });
        }
        counts.new++; counts.rows += parts.length;
      }
      insertImportedSnapshots(scoped, rows);
      if (opts.dryRun) throw new DryRun({ status: 'dry-run', counts });
      return { status: 'imported' as const, counts };
    });
  } catch (error) {
    if (error instanceof DryRun) return error.result;
    throw error;
  }
}
