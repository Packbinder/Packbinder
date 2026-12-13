import { eq } from 'drizzle-orm';
import type { Db } from './db/client';
import { instanceMeta } from './db/schema/meta';
import { runInTransaction } from './db/tx';
import { assertAdmin } from './auth/admin';
import type { UserContext } from './auth/types';
import { getRuntime } from './runtime';
import { sourceModules } from './modules/sources';
import type { SourceModule } from './modules/source-module';
import { fail } from './collection/rules';
import { OUTLIER_THRESHOLD } from './pricing/outliers';

export function confirmationSettings(db: Db): { confirmMinAgeDays: number; confirmMinEntries: number } {
  function read(key: string, fallback: number) {
    const raw = db.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value;
    if (raw === undefined) return fallback;
    const value = Number(raw); return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
  }
  return { confirmMinAgeDays: read('confirmMinAgeDays', 14), confirmMinEntries: read('confirmMinEntries', 5) };
}
export async function setConfirmationSettings(admin: UserContext, patch: Partial<ReturnType<typeof confirmationSettings>>): Promise<void> {
  const db = admin.db ?? getRuntime().db;
  runInTransaction(db, tx => { assertAdmin(tx, admin); setConfirmationSettingsSync(tx, patch); });
}
/** Innerhalb einer laufenden synchronen Admin-Transaktion (Ersteinrichtung). */
export function setConfirmationSettingsSync(tx: Db, patch: Partial<ReturnType<typeof confirmationSettings>>): void {
  for (const key of ['confirmMinAgeDays', 'confirmMinEntries'] as const) {
    const value = patch[key]; if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0) fail('NOT_ELIGIBLE');
    tx.insert(instanceMeta).values({ key, value: String(value) }).onConflictDoUpdate({ target: instanceMeta.key, set: { value: String(value) } }).run();
  }
}

/** Schwelle `T` der Ausreißerprüfung (Spec Preise §5): 0,2–5,0, Standard 0,5; wirkt ab dem nächsten Import. */
export function priceOutlierThreshold(db: Db): number {
  const value = Number(db.select().from(instanceMeta).where(eq(instanceMeta.key, 'priceOutlierThreshold')).get()?.value);
  return Number.isFinite(value) && value >= OUTLIER_THRESHOLD.min && value <= OUTLIER_THRESHOLD.max ? value : OUTLIER_THRESHOLD.default;
}
export async function setPriceOutlierThreshold(admin: UserContext, value: number): Promise<void> {
  const db = admin.db ?? getRuntime().db;
  runInTransaction(db, tx => {
    assertAdmin(tx, admin);
    if (typeof value !== 'number' || !Number.isFinite(value) || value < OUTLIER_THRESHOLD.min || value > OUTLIER_THRESHOLD.max) fail('INVALID_THRESHOLD');
    tx.insert(instanceMeta).values({ key: 'priceOutlierThreshold', value: String(value) }).onConflictDoUpdate({ target: instanceMeta.key, set: { value: String(value) } }).run();
  });
}

/** Quellen-Schalter; ohne gespeicherte Einstellung gilt `defaultEnabled` des Moduls (Spec Preise §7.1), unbekannte Quellen gelten als an. */
export function sourceEnabled(db: Db, id: string, module: Pick<SourceModule, 'defaultEnabled'> | undefined = sourceModules().find(s => s.id === id)): boolean {
  const value = db.select().from(instanceMeta).where(eq(instanceMeta.key, `source:${id}:enabled`)).get()?.value;
  return value === undefined ? module?.defaultEnabled ?? true : value !== 'false';
}
export async function setSourceEnabled(admin: UserContext, id: string, enabled: boolean): Promise<void> {
  const db = admin.db ?? getRuntime().db;
  runInTransaction(db, tx => {
    assertAdmin(tx, admin);
    if (!sourceModules().some(s => s.id === id) || typeof enabled !== 'boolean') fail('NOT_FOUND');
    tx.insert(instanceMeta).values({ key: `source:${id}:enabled`, value: String(enabled) }).onConflictDoUpdate({ target: instanceMeta.key, set: { value: String(enabled) } }).run();
  });
}

export function priceSourceOrder(db: Db): string[] {
  const value = db.select().from(instanceMeta).where(eq(instanceMeta.key, 'priceSourceOrder')).get()?.value;
  if (!value) return [];
  try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) && parsed.every(v => typeof v === 'string') ? parsed : []; } catch { return []; }
}
export async function setPriceSourceOrder(admin: UserContext, order: string[]): Promise<void> {
  const db = admin.db ?? getRuntime().db;
  runInTransaction(db, tx => {
    assertAdmin(tx, admin);
    if (!Array.isArray(order) || new Set(order).size !== order.length || order.some(id => !sourceModules().some(s => s.id === id && Object.keys(s.capabilities.prices.fields).length))) fail('NOT_FOUND');
    const value = JSON.stringify(order);
    tx.insert(instanceMeta).values({ key: 'priceSourceOrder', value }).onConflictDoUpdate({ target: instanceMeta.key, set: { value } }).run();
  });
}

// Impressum und Datenschutz (Plan M5 C2): reiner Text je Sprache, öffentlich lesbar, nur vom Admin geschrieben.
const LEGAL_MAX = 20000;
export type LegalText = { de: string; en: string };
export type LegalTexts = { imprint: LegalText; privacy: LegalText };
const LEGAL_KINDS = ['imprint', 'privacy'] as const;
const LANGS = ['de', 'en'] as const;
export function legalTexts(db: Db = getRuntime().db): LegalTexts {
  const read = (key: string) => db.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value ?? '';
  const texts = (kind: string): LegalText => ({ de: read(`legal:${kind}:de`), en: read(`legal:${kind}:en`) });
  return { imprint: texts('imprint'), privacy: texts('privacy') };
}
export async function setLegalTexts(admin: UserContext, texts: LegalTexts): Promise<void> {
  const db = admin.db ?? getRuntime().db;
  runInTransaction(db, tx => {
    assertAdmin(tx, admin);
    for (const kind of LEGAL_KINDS) for (const lang of LANGS) {
      const value: unknown = texts?.[kind]?.[lang];
      if (typeof value !== 'string' || value.length > LEGAL_MAX) fail('INVALID_TEXT');
      const text = value.replace(/\r\n?/g, '\n').trimEnd();
      tx.insert(instanceMeta).values({ key: `legal:${kind}:${lang}`, value: text }).onConflictDoUpdate({ target: instanceMeta.key, set: { value: text } }).run();
    }
  });
}
