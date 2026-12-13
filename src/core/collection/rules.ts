import { APIError } from 'better-auth/api';
import { loadConfig } from '../config';
import { coreCategorySchema } from '../modules/game-manifest';
import { gameModules } from '../modules/games';
import { GRADE_CERT_MAX, GRADE_COMPANIES, GRADE_LABEL_MAX, type GradeFields } from './grading';
import type { EntryInput } from './types';

export function fail(code: string, extra: Record<string, unknown> = {}): never {
  const status = code === 'NOT_FOUND' ? 'NOT_FOUND' : code === 'RATE_LIMITED' || code === 'UPLOAD_BUSY' ? 'TOO_MANY_REQUESTS' : code === 'LOW_SPACE' ? 'INSUFFICIENT_STORAGE'
    : code === 'TOO_LARGE' || code === 'THEME_TOO_LARGE' ? 'PAYLOAD_TOO_LARGE'
    : ['FOLDER_EXISTS', 'NOT_ELIGIBLE', 'OPENING_RESET_ONLY', 'OPENING_HAS_SALES', 'ENTRY_NOT_ACTIVE', 'OPEN_SEALED_ONLY', 'NOT_OPENED', 'OPENED_STAYS_SEALED', 'NOT_SOLD', 'ENTRY_SOLD', 'NOT_ORDERED', 'IDENTITY_TAKEN', 'NUMBER_TAKEN', 'VARIANT_IN_USE', 'CORRECTION_LIMIT', 'ACCOUNT_NOT_EMPTY', 'ALREADY_RESTORED', 'PACKAGE_OLDER', 'THEME_LIMIT', 'THEME_DEFAULT_REQUIRED', 'SETUP_DONE'].includes(code) ? 'CONFLICT'
    : code === 'THEMES_LOCKED' ? 'FORBIDDEN'
    : ['PACKAGE_IMPORTING', 'DB_BUSY'].includes(code) ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST';
  throw new APIError(status, { code, message: code, ...extra });
}
export function collectionConfig() {
  return loadConfig({ TZ: process.env.TZ, ENTRY_LIMIT_PER_HOUR: process.env.ENTRY_LIMIT_PER_HOUR,
    PRODUCT_LIMIT_PER_HOUR: process.env.PRODUCT_LIMIT_PER_HOUR, CONFIRM_LIMIT_PER_HOUR: process.env.CONFIRM_LIMIT_PER_HOUR, PHOTO_LIMIT_PER_HOUR: process.env.PHOTO_LIMIT_PER_HOUR });
}
export function gameManifest(id: string) {
  const game = gameModules().find(g => g.manifest.id === id); if (!game) fail('UNKNOWN_GAME'); return game.manifest;
}
export function validName(name: string, max: number): string {
  if (typeof name !== 'string' || !name.trim().length || name.trim().length > max) fail('INVALID_NAME'); return name.trim();
}
export function validDate(value: string | null | undefined, now = new Date(), maxTomorrow = true, code = 'INVALID_DATE'): void {
  if (value == null) return;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail(code);
  if (!maxTomorrow) return;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: collectionConfig().timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (key: string) => parts.find(p => p.type === key)!.value;
  const tomorrow = new Date(`${part('year')}-${part('month')}-${part('day')}T00:00:00Z`); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (value > tomorrow.toISOString().slice(0, 10)) fail(code);
}
export function validUrl(value: string): URL {
  if (typeof value !== 'string' || value.length > 500) fail('INVALID_URL');
  try { const url = new URL(value); if (url.protocol !== 'https:' || url.username || url.password) fail('INVALID_URL'); return url; }
  catch { return fail('INVALID_URL'); }
}
export function validCategory(value: unknown): void { if (!coreCategorySchema.safeParse(value).success) fail('INVALID_CATEGORY'); }
/** Grading einer Eingabe (Spec Grading §1) ohne Rand; leer heißt roh. Firma aus der festen Liste, Firma und Note nur zusammen, Zertifikat nur mit Firma. */
export function gradeOf(input: { gradeCompany?: unknown; gradeLabel?: unknown; gradeCert?: unknown }): GradeFields {
  const text = (value: unknown, max: number, code: string): string | null => {
    if (value == null) return null;
    if (typeof value !== 'string' || value.trim().length > max) fail(code);
    return value.trim() || null;
  };
  const company = input.gradeCompany === '' || input.gradeCompany == null ? null : input.gradeCompany;
  if (company !== null && !(GRADE_COMPANIES as readonly unknown[]).includes(company)) fail('INVALID_GRADE_COMPANY');
  const gradeLabel = text(input.gradeLabel, GRADE_LABEL_MAX, 'INVALID_GRADE_LABEL'); const gradeCert = text(input.gradeCert, GRADE_CERT_MAX, 'INVALID_GRADE_CERT');
  if ((company === null) !== (gradeLabel === null) || (company === null && gradeCert !== null)) fail('INVALID_GRADE');
  return { gradeCompany: company as string | null, gradeLabel, gradeCert };
}
export function validateEntry(input: EntryInput): void {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 10000) fail('INVALID_QUANTITY');
  if (input.purchaseMinor != null && (!Number.isInteger(input.purchaseMinor) || input.purchaseMinor < 0 || input.purchaseMinor > 10000000)) fail('INVALID_PRICE');
  validDate(input.purchaseDate);
  if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 500)) fail('INVALID_NOTE');
  if (!!input.itemId === !!input.ownProductId) fail('NOT_FOUND');
  gradeOf(input);
}
/**
 * Invarianten des Öffnungsbaums (Spec Öffnen §3) über eine vollständige Menge Posten eines Kontos: `opened` nur Sealed; jeder Eltern-Posten
 * ist in der Menge, Sealed und `opened`; kein Selbstverweis, kein Zyklus. Für Schreibwege, die mehrere Posten auf einmal anlegen
 * (Wiederherstellen, Konto-Import); einzelne Schreibwege prüfen dasselbe am Eltern-Posten.
 */
/** Höchste Tiefe des Öffnungsbaums (Vorfahren je Posten); Verteilen und Wiederherstellen brechen darüber ab. */
export const MAX_OPENING_DEPTH = 32;
export function validateOpeningTree(rows: { id: string; status: string; kind: 'card' | 'sealed'; openedFromEntryId: string | null }[]): void {
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const row of rows) {
    if (row.status === 'opened' && row.kind !== 'sealed') fail('INVALID_EXPORT');
    // Bestellt hat keine Öffnungsherkunft (Spec Bestellt §2).
    if (row.status === 'ordered' && row.openedFromEntryId !== null) fail('INVALID_EXPORT');
    const seen = new Set([row.id]);
    for (let parentId = row.openedFromEntryId; parentId !== null;) {
      const parent = byId.get(parentId);
      if (!parent || seen.has(parentId) || parent.status !== 'opened' || parent.kind !== 'sealed' || seen.size > MAX_OPENING_DEPTH) fail('INVALID_EXPORT');
      seen.add(parentId); parentId = parent.openedFromEntryId;
    }
  }
}
export function validateTraits(input: EntryInput, object: { kind: string; gameId: string; languages: string[] | null; variants: string[] | null }) {
  const manifest = gameManifest(object.gameId);
  if (!(object.languages?.length ? object.languages : manifest.languages).includes(input.language)) fail('INVALID_LANGUAGE');
  if (object.kind !== 'card' && gradeOf(input).gradeCompany !== null) fail('NOT_GRADABLE');
  if (object.kind === 'card') {
    if (!input.variant || !object.variants?.includes(input.variant)) fail('INVALID_VARIANT');
    if (!['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'].includes(input.condition)) fail('INVALID_CONDITION');
  } else {
    if (input.variant != null) fail('INVALID_VARIANT');
    if (!['sealed', 'damaged'].includes(input.condition)) fail('INVALID_CONDITION');
  }
}
