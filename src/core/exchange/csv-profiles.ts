import { gameManifest } from '../collection/rules';
import type { GameModule, ImportProfile, ProfileImport } from '../modules/game-module';
import { gameModules } from '../modules/games';

// Import aus anderen Apps (Spec Fremd-Import §2, §3): feste Tabelle der Spaltennamen und Werte je Profil, erkannt an den Spaltennamen,
// nie an der Position. Spiel, Zuordnung über Set und Nummer und Druck kommen aus den Modulen (`GameModule.imports`); hier steht kein Spiel.
export type CsvProfile = ImportProfile;
export type ProfileField = 'name' | 'set' | 'number' | 'print' | 'quantity' | 'condition' | 'language' | 'price' | 'currency' | 'date' | 'proxy' | 'game' | 'grade' | 'watchlist';
type Profile = {
  id: CsvProfile; required: ProfileField[]; columns: Partial<Record<ProfileField, string>>;
  /** Woher das Spiel kommt: aus dem einzigen Modul mit `only`, aus dem Formular oder aus der Spiel-Spalte über `categories`. */ game: 'only' | 'form' | 'category';
  conditions: Record<string, string>;
  /** Sprache: `codes` nimmt Codes und bildet nur die Ausnahmen ab, `names` kennt nur die Tabelle. */ languages?: { mode: 'codes' | 'names'; map: Record<string, string> };
};
const normal = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
const PROFILES: Profile[] = [
  { id: 'manabox', game: 'only', required: ['name', 'set', 'number', 'quantity'],
    columns: { name: 'Name', set: 'Set code', number: 'Collector number', print: 'Foil', quantity: 'Quantity', condition: 'Condition', language: 'Language', price: 'Purchase price',
      currency: 'Purchase price currency', date: 'Added', proxy: 'Proxy' },
    conditions: { mint: 'MT', near_mint: 'NM', excellent: 'EX', good: 'GD', light_played: 'LP', played: 'PL', poor: 'PO' },
    languages: { mode: 'codes', map: { zh_cn: 'zh-Hans', zh_tw: 'zh-Hant' } } },
  { id: 'dragonshield', game: 'form', required: ['name', 'set', 'number', 'quantity'],
    columns: { name: 'Card Name', set: 'Set Code', number: 'Card Number', quantity: 'Quantity', condition: 'Condition', print: 'Printing', language: 'Language', price: 'Price Bought', date: 'Date Bought' },
    conditions: { mint: 'MT', nearmint: 'NM', excellent: 'EX', good: 'GD', lightplayed: 'LP', played: 'PL', poor: 'PO' },
    languages: { mode: 'names', map: { english: 'en', german: 'de', french: 'fr', italian: 'it', spanish: 'es', portuguese: 'pt', japanese: 'ja', korean: 'ko', russian: 'ru',
      chinese: 'zh-Hans', 'simplified chinese': 'zh-Hans', 'traditional chinese': 'zh-Hant' } } },
  // Zustände außer `Near Mint` sind in der Schreibweise des Exports nicht belegt: Zeilenfehler, bis ein echter Wert vorliegt (Spec §3).
  { id: 'collectr', game: 'category', required: ['name', 'game', 'quantity'],
    columns: { name: 'Product Name', game: 'Category', set: 'Set', number: 'Card Number', print: 'Variance', quantity: 'Quantity', condition: 'Card Condition', grade: 'Grade',
      price: 'Average Cost Paid', date: 'Date Added', watchlist: 'Watchlist' },
    conditions: { 'near mint': 'NM' } },
];

export class CsvRowError extends Error { constructor(readonly field: string, readonly code: string) { super(code); } }
export type ProfileHeader = { profile: CsvProfile; game: Profile['game']; columns: Map<ProfileField, number>; ignoredColumns: string[] };

/** Profil der Kopfzeile: das erste, dessen Pflichtspalten alle da sind; sonst `null` (eigenes Format). Bei doppeltem Namen gilt die erste Spalte. */
export function detectProfile(header: string[], shownColumns: number): ProfileHeader | null {
  const names = header.map(normal);
  const profile = PROFILES.find(p => p.required.every(field => names.includes(normal(p.columns[field]!))));
  if (!profile) return null;
  const byName = new Map(Object.entries(profile.columns).map(([field, name]) => [normal(name), field as ProfileField]));
  const columns = new Map<ProfileField, number>(); const ignoredColumns: string[] = [];
  header.forEach((raw, index) => {
    const name = names[index]; if (!name) return;
    const field = byName.get(name);
    if (field && !columns.has(field)) columns.set(field, index); else ignoredColumns.push(raw.trim().slice(0, 60));
  });
  return { profile: profile.id, game: profile.game, columns, ignoredColumns: ignoredColumns.slice(0, shownColumns) };
}
const profileOf = (id: CsvProfile) => PROFILES.find(p => p.id === id)!;
/** Nur eigene Einträge einer Tabelle: Werte aus der Datei wie `constructor` oder `__proto__` treffen nie eine geerbte Eigenschaft. */
const own = (table: Record<string, string>, key: string) => (Object.hasOwn(table, key) ? table[key] : undefined);
const importOf = (module: GameModule, profile: CsvProfile): ProfileImport | undefined => module.imports?.[profile];

/** Zustand aus der Profil-Tabelle, ohne Groß-/Kleinschreibung; leer bleibt leer, ein unbekannter Wert ist ein Zeilenfehler. */
export function profileCondition(profile: CsvProfile, raw: string): string | null {
  if (!raw) return null;
  const condition = own(profileOf(profile).conditions, raw.toLowerCase());
  if (!condition) throw new CsvRowError('condition', 'CSV_INVALID_CONDITION');
  return condition;
}
/** Sprache aus der Profil-Tabelle in der Schreibung des Manifests; was das Spiel nicht führt, ist ein Zeilenfehler (kein stilles Ersetzen). */
export function profileLanguage(profile: CsvProfile, gameId: string, raw: string): string | null {
  const table = profileOf(profile).languages;
  if (!raw || !table) return null;
  const lower = raw.toLowerCase(); const code = own(table.map, lower) ?? (table.mode === 'codes' ? lower : undefined);
  const language = code && gameManifest(gameId).languages.find(l => l.toLowerCase() === code.toLowerCase());
  if (!language) throw new CsvRowError('language', 'INVALID_LANGUAGE');
  return language;
}
/**
 * Spiel der Zeile über die Module: `only` (das einzige Modul mit diesem Profil), `form` (Spiel aus dem Formular) oder `category` (das Modul,
 * dessen `categories` den Wert führt). `enabled` liefert die ID nur für eingeschaltete Spiele; sonst ist es ein Zeilenfehler `game`.
 */
export function profileGame(header: ProfileHeader, category: string, formGame: string | undefined, enabled: (id: string) => string | undefined): string {
  const modules = gameModules();
  const id = header.game === 'form' ? formGame
    : header.game === 'only' ? (only => (only.length === 1 ? only[0].manifest.id : undefined))(modules.filter(m => importOf(m, header.profile)?.only))
      : category ? modules.find(m => importOf(m, header.profile)?.categories?.some(c => c.toLowerCase() === category.toLowerCase()))?.manifest.id : undefined;
  const gameId = id && enabled(id);
  if (!gameId) throw new CsvRowError('game', 'UNKNOWN_GAME');
  return gameId;
}
/** Dürfen Set-Code und Nummer dieses Profils im Spiel zuordnen? Nur, wo das Modul es sagt (Spec §1). */
export const profileMatchesSetNumber = (profile: CsvProfile, gameId: string) => importOf(gameModules().find(m => m.manifest.id === gameId)!, profile)?.matchSetNumber === true;
/**
 * Druck der Datei über das Modul (Spec §2): Variante, wenn das Modul den Rohwert auf eine seiner Varianten abbildet, sonst bleibt der Rohwert als
 * Hinweis (`variant_hint`). Sealed hat keine Variante.
 */
export function profileVariant(profile: CsvProfile, gameId: string, kind: 'card' | 'sealed', raw: string): { variant: string | null; variantHint: string | null } {
  if (!raw || kind !== 'card') return { variant: null, variantHint: null };
  const game = gameModules().find(m => m.manifest.id === gameId)!;
  const variant = importOf(game, profile)?.variant?.(raw);
  return variant && game.manifest.variants.some(v => v.id === variant) ? { variant, variantHint: null } : { variant: null, variantHint: raw };
}
/** Ausgelassen und gezählt (Spec §2): Collectr `Watchlist=true`; keine Wunschliste aus fremden Dateien. */
export const profileSkips = (watchlist: string) => watchlist.toLowerCase() === 'true';
/** ManaBox `Proxy=true`: Hinweis an der Zeile. */
export const profileProxy = (proxy: string) => proxy.toLowerCase() === 'true';
/** Collectr `Grade`: `Ungraded` oder leer ist kein Grading, sonst `<Firma> <Note> <Text>`; der Text wird verworfen. */
export function profileGrade(raw: string): { company: string; label: string } {
  if (!raw || raw.toLowerCase() === 'ungraded') return { company: '', label: '' };
  const [company = '', label = ''] = raw.split(/\s+/);
  return { company, label };
}
export const PROXY_NOTE = 'Proxy laut Datei';
/** Kaufpreis ohne Währungsspalte (Spec §2): nie eine Währung raten, nur den Rohwert als Notiz. */
export const priceNote = (raw: string) => `Kaufpreis laut Datei: ${raw}, ohne Währung`;
/** Rohwert ohne Betrag: leer oder null (`0`, `0.00`, `0.0000`), wie Collectr „nicht erfasst“ schreibt. */
export const emptyAmount = (raw: string) => !raw || /^0+(?:[.,]0+)?$/.test(raw);

/** Vertrag der Module (Spec §2): höchstens ein Modul mit `only` je Profil. */
export function importContractErrors(modules: readonly GameModule[]): string[] {
  const errors: string[] = [];
  for (const { id } of PROFILES) {
    const only = modules.filter(m => importOf(m, id)?.only).map(m => m.manifest.id);
    if (only.length > 1) errors.push(`imports.${id}.only: ${only.join(', ')}`);
  }
  return errors;
}
