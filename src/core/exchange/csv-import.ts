import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { ulid } from 'ulidx';
import type { UserContext } from '../auth/types';
import { normalizeSearch } from '../catalog/records';
import { numberKey } from '../catalog/ids';
import { collectionTransaction, orderDay } from '../collection/commands';
import { pendingCount } from '../collection/repo/pending';
import { GRADE_COMPANIES } from '../collection/grading';
import { fail, gameManifest, gradeOf, validDate } from '../collection/rules';
import { catalogGame } from '../db/schema/catalog';
import { gameModules } from '../modules/games';
import { sourceModules } from '../modules/sources';
import { knownCurrencies, mainCurrency } from '../pricing/currency';
import { decodeCsv, parseCsv, unprotectCell } from './csv-parse';
import { CsvRowError as RowError, detectProfile, emptyAmount, priceNote, profileCondition, profileGame, profileGrade, profileLanguage, profileMatchesSetNumber, profileProxy, profileSkips, profileVariant,
  PROXY_NOTE, type CsvProfile, type ProfileField, type ProfileHeader } from './csv-profiles';
import { catalogCardsByNumber, catalogItemsByKey, catalogSetCodes } from './import';
import { duplicateCheck, duplicateEntries, PENDING_FILE_MAX_LINES } from './pending-import';
import { addOrderImportKey, insertOrderPending, knownOrderKeys } from './repo/order-import';

// CSV-Import in „Zu klären“ (Spec CSV §1): Jede Zeile landet zuerst in der Liste und wird dort bestätigt. Die Vorschau schreibt nichts;
// beim Übernehmen kommen die gültigen Zeilen in einer Transaktion. Eine schlechte Zeile blockiert die übrigen nicht. Die Datei wird nicht gespeichert.
export const CSV_MAX_BYTES = 5 * 1024 * 1024;
export const CSV_MAX_LINES = PENDING_FILE_MAX_LINES;
/** Obergrenze offener Zeilen in „Zu klären“ je Konto. */
export const PENDING_MAX = 10_000;
/** So viele Zeilenfehler und Spaltennamen zeigt die Vorschau höchstens; `counts.errors` zählt alle. */
const SHOWN_ERRORS = 100; const SHOWN_COLUMNS = 40;
const MAX_MINOR = 10_000_000;

/** Beispieldatei (Spec CSV §1): Kopfzeile und zwei erfundene Zeilen, Spiel aus dem Formular. */
export const CSV_TEMPLATE = '\uFEFF' + [
  'Art;Spiel;Name;Set;Nummer;Variante;Sprache;Zustand;Menge;Kaufpreis;Währung;Kaufdatum;Notiz;Status',
  'card;;Erfundene Karte;ABC;12;;de;NM;2;3,50;EUR;2026-01-15;Beispielzeile;',
  'sealed;;Erfundenes Display;;;;en;sealed;1;89,90;EUR;2026-01-20;Noch unterwegs;ordered', ''].join('\r\n');

const COLUMNS = {
  kind: ['art', 'kind', 'type'], game: ['spiel', 'game'], name: ['name'], set: ['set'], number: ['nummer', 'number'], variant: ['variante', 'variant'], language: ['sprache', 'language'],
  condition: ['zustand', 'condition'], quantity: ['menge', 'quantity'], price: ['kaufpreis', 'purchase price'], minor: ['kaufpreis (minor je stück)', 'purchase price (minor per piece)'],
  currency: ['währung', 'currency'], date: ['kaufdatum', 'purchase date'], note: ['notiz', 'note'], status: ['status'], statusAt: ['statusdatum', 'status date'],
  gradeCompany: ['grading'], gradeLabel: ['grade'], gradeCert: ['zertifikat', 'certificate'],
} as const;
type Column = keyof typeof COLUMNS;
/** Verkaufsspalten des eigenen Exports: ein Verkauf wird hier nicht übernommen, die Vorschau nennt sie (Spec CSV §1). */
const SALE_COLUMNS = ['verkaufspreis (minor je stück)', 'verkaufswährung', 'gebühren (minor)', 'plattform', 'sale price (minor per piece)', 'sale currency', 'fees (minor)', 'platform'];
const LIMITS: Partial<Record<Column, number>> = { name: 200, set: 200, number: 50, variant: 60, language: 20, condition: 20, note: 500 };
const CARD_CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];

export type CsvRowError = { line: number; field: string; code: string };
export type CsvCounts = { rows: number; new: number; likelyDuplicate: number; alreadyImported: number; matched: number; skippedStatus: number; errors: number };
/** Hinweise an übernommenen Zeilen einer fremden Datei (Spec Fremd-Import §2): Kaufpreis ohne Währung, Proxy, Druck ohne Abbildung. */
export type CsvHints = { price: number; proxy: number; variant: number };
export type CsvImportResult = { status: 'preview' | 'imported'; counts: CsvCounts; errors: CsvRowError[]; ignoredColumns: string[]; saleColumns: string[];
  /** Erkanntes Format einer anderen App, `null` beim eigenen. */ profile: CsvProfile | null; /** Ausgelassene Zeilen (Collectr-Wunschliste). */ skippedRows: number; hints: CsvHints };
export type CsvImportOptions = { /** Spiel aus dem Formular für Zeilen ohne eigenes. */ gameId?: string; dryRun?: boolean; /** „Als neuen Vorgang importieren“: gleiche Zeilen gelten als neu. */ asNew?: boolean; now?: Date };

const normal = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
/** Spalten aus der Kopfzeile; bei doppeltem Namen gilt die erste. Quell-Spalten heißen wie die Quelle: `<Name>-ID` oder `<Name> ID`. */
function readHeader(header: string[]) {
  const known = new Map<string, Column>(Object.entries(COLUMNS).flatMap(([column, names]) => names.map(name => [name, column as Column] as const)));
  const sources = new Map(sourceModules().flatMap(s => (s.name ? [`${s.name.toLowerCase()}-id`, `${s.name.toLowerCase()} id`].map(name => [name, s.id] as const) : [])));
  const columns = new Map<Column, number>(); const sourceColumns = new Map<string, number>();
  const ignoredColumns: string[] = []; const saleColumns: string[] = [];
  // Die Grading-Spalten zählen nur neben `Grading` (Spec Grading §4): Andere Apps meinen mit `Grade` oder `Certificate` oft etwas anderes.
  // `Note` ist im eigenen Export die Grading-Note, im Englischen die Notiz: die Note nur neben `Grading` und ohne `Grade`.
  const names = header.map(normal); const graded = names.includes('grading'); const noteIsGrade = graded && !names.includes('grade');
  const columnOf = (name: string) => {
    if (name === 'note' && noteIsGrade) return 'gradeLabel';
    const column = known.get(name);
    return !graded && (column === 'gradeLabel' || column === 'gradeCert') ? undefined : column;
  };
  header.forEach((raw, index) => {
    const name = normal(raw); const column = columnOf(name); const source = sources.get(name); if (!name) return;
    if (column && !columns.has(column)) columns.set(column, index);
    else if (source && !sourceColumns.has(source)) sourceColumns.set(source, index);
    else (SALE_COLUMNS.includes(name) ? saleColumns : ignoredColumns).push(raw.trim().slice(0, 60));
  });
  return { columns, sourceColumns, ignoredColumns: ignoredColumns.slice(0, SHOWN_COLUMNS), saleColumns: saleColumns.slice(0, SHOWN_COLUMNS) };
}

/** Dezimalwert je Stück (`12,50`, `12.50`, höchstens zwei Nachkommastellen); Tausender-Trennzeichen werden nicht geraten. */
function parsePrice(value: string): number | null {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value); if (!match) return null;
  const minor = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return minor <= MAX_MINOR ? minor : null;
}
function parseMinor(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const minor = Number(value); return minor <= MAX_MINOR ? minor : null;
}

/** Sprache in der Schreibung des Manifests (`zh-Hant`), ohne Groß-/Kleinschreibung; eine unbekannte bleibt klein und kommt so in die Zeile. */
function languageOf(gameId: string, value: string): string | null {
  if (!value) return null;
  const lower = value.toLowerCase();
  return gameManifest(gameId).languages.find(language => language.toLowerCase() === lower) ?? lower;
}

const validDay = (value: string, now: Date, field: string) => {
  try { validDate(value, now); } catch { throw new RowError(field, 'INVALID_DATE'); }
  return value;
};
/** Grading einer Zeile mit denselben Regeln wie am Posten (Spec Grading §1); die Firma ohne Groß-/Kleinschreibung. Jeder Verstoß ist ein Zeilenfehler. */
function gradeCells(company: string, label: string, cert: string, kind: 'card' | 'sealed') {
  try {
    const grade = gradeOf({ gradeCompany: GRADE_COMPANIES.find(known => known.toLowerCase() === company.toLowerCase()) ?? company, gradeLabel: label, gradeCert: cert });
    if (kind !== 'card' && grade.gradeCompany !== null) fail('NOT_GRADABLE');
    return grade;
  } catch (error) { throw new RowError('grading', (error as { body?: { code?: string } }).body?.code ?? 'INVALID_GRADE'); }
}
/** Feste Spiel-Auswahl: ID oder Name des Moduls, ohne Groß-/Kleinschreibung; nur eingeschaltete Spiele. */
function gameResolver(ctx: UserContext) {
  const enabled = new Set(ctx.db!.select({ id: catalogGame.id }).from(catalogGame).where(eq(catalogGame.enabled, true)).all().map(g => g.id));
  const byName = new Map(gameModules().flatMap(({ manifest }) => (enabled.has(manifest.id) ? [manifest.id, manifest.names.de, manifest.names.en].map(name => [name.toLowerCase(), manifest.id] as const) : [])));
  return (value: string) => byName.get(value.toLowerCase());
}

/**
 * Kennung einer Zeile (Spec CSV §1): normierte Spalten, laufende Nummer unter gleichen Zeilen der Datei, bei einem neuen Vorgang dessen Kennung.
 * Fremde Profile mit eigenem Präfix (`csv:manabox:…`, Spec Fremd-Import §2); Kennungen des eigenen Formats bleiben, wie sie sind.
 */
const rowKey = (normalized: string, running: number, batch: string | null, profile: CsvProfile | null = null) =>
  `csv:${profile ? `${profile}:` : ''}${createHash('sha256').update(JSON.stringify([normalized, running, batch])).digest('hex')}`;

type RowEnv = { now: Date; main: string; currencies: string[]; formGame: string | undefined; resolveGame: (value: string) => string | undefined };
/**
 * Zeile einer fremden Datei (Spec Fremd-Import §2, §3) mit denselben Feldern wie im eigenen Weg, oder `null`, wenn das Profil sie auslässt.
 * Kaufpreis nur mit Währungsspalte; sonst steht der Rohwert in der Notiz. Der Rohwert des Drucks gehört zur Kennung.
 */
function foreignRow(header: ProfileHeader, cells: string[], env: RowEnv) {
  const cell = (field: ProfileField) => {
    const index = header.columns.get(field); const value = index === undefined ? '' : (cells[index] ?? '').trim();
    const column = ({ set: 'set', number: 'number', print: 'variant', language: 'language', condition: 'condition', name: 'name' } as Partial<Record<ProfileField, Column>>)[field];
    if (value.length > (column ? LIMITS[column] ?? 200 : 200)) throw new RowError(column ?? field, field === 'name' ? 'INVALID_NAME' : 'CSV_TOO_LONG');
    return value;
  };
  if (profileSkips(cell('watchlist'))) return null;
  const name = cell('name'); if (!name) throw new RowError('name', 'INVALID_NAME');
  const rawQuantity = cell('quantity'); const quantity = /^\d+$/.test(rawQuantity) ? Number(rawQuantity) : 0;
  if (quantity < 1 || quantity > 10000) throw new RowError('quantity', 'INVALID_QUANTITY');
  // Collectr: Sealed an leerer Nummer (Formatnachweis §3); ManaBox und Dragon Shield führen nur Karten.
  const kind: 'card' | 'sealed' = header.columns.has('game') && !cell('number') ? 'sealed' : 'card';
  const gameId = profileGame(header, cell('game'), env.formGame, env.resolveGame);
  const rawCondition = profileCondition(header.profile, cell('condition'));
  const condition = kind === 'card' ? rawCondition : null;
  const language = profileLanguage(header.profile, gameId, cell('language'));
  const notes: string[] = []; const hints: (keyof CsvHints)[] = [];
  // Ohne Währung (keine Spalte oder leere Zelle) kein Kaufpreis: Packbinder rät nie eine Währung; ohne Preis zählt die Kontowährung nicht.
  const rawPrice = cell('price'); const rawCurrency = cell('currency').toUpperCase(); let purchaseMinor: number | null = null; let purchaseCurrency = env.main;
  if (rawCurrency && rawPrice) {
    purchaseMinor = parsePrice(rawPrice);
    if (purchaseMinor === null) throw new RowError('price', 'INVALID_PRICE');
    if (!env.currencies.includes(rawCurrency)) throw new RowError('currency', 'INVALID_CURRENCY');
    purchaseCurrency = rawCurrency;
  } else if (!emptyAmount(rawPrice)) { notes.push(priceNote(rawPrice)); hints.push('price'); }
  if (profileProxy(cell('proxy'))) { notes.push(PROXY_NOTE); hints.push('proxy'); }
  // ManaBox `Added` ist ein ISO-Zeitstempel: nur der Tag zählt.
  const rawDate = cell('date').slice(0, 10); const purchaseDate = rawDate ? validDay(rawDate, env.now, 'date') : null;
  const { company, label } = profileGrade(cell('grade'));
  const grade = gradeCells(company, label, '', kind);
  const print = cell('print') || null;
  const { variant, variantHint } = profileVariant(header.profile, gameId, kind, print ?? '');
  if (variantHint) hints.push('variant');
  const row = { kind, gameId, name, setName: cell('set') || null, number: cell('number') || null, variant, variantHint, language, condition, quantity, purchaseMinor, purchaseCurrency,
    purchaseDate, note: notes.join('; '), status: 'active' as const, statusAt: null, ...grade };
  // Die Währung nur mit übernommenem Preis: Sonst wäre es die Kontowährung, und nach deren Wechsel gälte dieselbe Datei als neu.
  const parts = [header.profile, kind, gameId, normalizeSearch(name), row.setName?.toLowerCase() ?? null, row.number && numberKey(row.number), print, language, condition, quantity, purchaseMinor,
    purchaseMinor === null ? null : purchaseCurrency, purchaseDate, row.note, grade.gradeCompany, grade.gradeLabel];
  return { row, normalized: JSON.stringify(parts), hints, bySetNumber: profileMatchesSetNumber(header.profile, gameId) };
}

/**
 * Prüft die Datei und schreibt ohne `dryRun` die gültigen, neuen Zeilen in die Liste des Kontos aus `ctx`. Zuordnung: eindeutiger
 * Quell-Schlüssel, sonst bei Karten Set-Code und Nummer; nie über den Namen allein. Die Zeile bleibt in jedem Fall zum Bestätigen in der Liste.
 */
export async function importCsv(ctx: UserContext, body: Uint8Array, opts: CsvImportOptions = {}): Promise<CsvImportResult> {
  const { header, rows } = parseCsv(decodeCsv(body), CSV_MAX_LINES);
  const foreign = detectProfile(header, SHOWN_COLUMNS);
  const { columns, sourceColumns, ignoredColumns, saleColumns } = foreign ? { ...readHeader([]), ignoredColumns: foreign.ignoredColumns } : readHeader(header);
  if (!foreign && (!columns.has('name') || !columns.has('quantity'))) fail('CSV_MISSING_COLUMN');
  const now = opts.now ?? new Date();
  return collectionTransaction(ctx, scoped => {
    const db = scoped.db!;
    const resolveGame = gameResolver(scoped);
    if (opts.gameId !== undefined && !resolveGame(opts.gameId)) fail('UNKNOWN_GAME');
    const fallbackGame = opts.gameId !== undefined ? resolveGame(opts.gameId) : undefined;
    // Dragon Shield nennt das Spiel nicht (je Spiel eine eigene App): ohne Spiel aus dem Formular gar nicht erst lesen (Spec Fremd-Import §2).
    if (foreign?.game === 'form' && !fallbackGame) fail('CSV_GAME_REQUIRED');
    const main = mainCurrency(scoped); const currencies = knownCurrencies(); const batch = opts.asNew ? ulid() : null;
    const counts: CsvCounts = { rows: rows.length, new: 0, likelyDuplicate: 0, alreadyImported: 0, matched: 0, skippedStatus: 0, errors: 0 };
    const errors: CsvRowError[] = []; const running = new Map<string, number>(); const legacyRunning = new Map<string, number>(); const parsed = [];
    const keyFor = (counter: Map<string, number>, normalized: string) => { const seen = counter.get(normalized) ?? 0; counter.set(normalized, seen + 1); return rowKey(normalized, seen, batch, foreign?.profile); };
    let skippedRows = 0;
    for (const { line, cells } of rows) {
      try {
        if (cells.length > header.length) throw new RowError('columns', 'CSV_TOO_MANY_CELLS');
        if (foreign) {
          const read = foreignRow(foreign, cells, { now, main, currencies, formGame: fallbackGame, resolveGame });
          if (!read) { skippedRows++; continue; }
          const key = keyFor(running, read.normalized);
          parsed.push({ row: read.row, keys: [], key, knownAs: key, hints: read.hints, bySetNumber: read.bySetNumber });
          continue;
        }
        const cell = (column: Column) => {
          const index = columns.get(column); const raw = index === undefined ? '' : (cells[index] ?? '').trim();
          // Der eigene Export entschärft Formelzeichen mit ' (`protectCell`); hier zählt wieder der Text, die Länge erst danach.
          const value = unprotectCell(raw);
          if (value.length > (LIMITS[column] ?? 200)) throw new RowError(column, column === 'name' ? 'INVALID_NAME' : column === 'note' ? 'INVALID_NOTE' : 'CSV_TOO_LONG');
          return value;
        };
        const status = cell('status').toLowerCase();
        if (status === 'opened' || status === 'sold') { counts.skippedStatus++; continue; }
        if (status && status !== 'active' && status !== 'ordered') throw new RowError('status', 'CSV_INVALID_STATUS');
        const name = cell('name'); if (!name) throw new RowError('name', 'INVALID_NAME');
        const rawQuantity = cell('quantity'); const quantity = /^\d+$/.test(rawQuantity) ? Number(rawQuantity) : 0;
        if (quantity < 1 || quantity > 10000) throw new RowError('quantity', 'INVALID_QUANTITY');
        const rawKind = cell('kind').toLowerCase();
        if (rawKind && rawKind !== 'card' && rawKind !== 'sealed') throw new RowError('kind', 'CSV_INVALID_KIND');
        const kind: 'card' | 'sealed' = rawKind === 'sealed' ? 'sealed' : 'card';
        const rawGame = cell('game'); const gameId = rawGame ? resolveGame(rawGame) : fallbackGame;
        if (!gameId) throw new RowError('game', 'UNKNOWN_GAME');
        const rawMinor = cell('minor'); const rawPrice = cell('price');
        const purchaseMinor = rawMinor ? parseMinor(rawMinor) : rawPrice ? parsePrice(rawPrice) : null;
        if ((rawMinor || rawPrice) && purchaseMinor === null) throw new RowError('price', 'INVALID_PRICE');
        const purchaseCurrency = cell('currency').toUpperCase() || main;
        if (!currencies.includes(purchaseCurrency)) throw new RowError('currency', 'INVALID_CURRENCY');
        const purchaseDate = cell('date') ? validDay(cell('date'), now, 'date') : null;
        const statusAt = status === 'ordered' ? (cell('statusAt') ? validDay(cell('statusAt'), now, 'statusAt') : orderDay(purchaseDate)) : null;
        const rawCondition = cell('condition');
        const condition = CARD_CONDITIONS.includes(rawCondition.toUpperCase()) ? rawCondition.toUpperCase() : rawCondition.toLowerCase() || null;
        const grade = gradeCells(cell('gradeCompany'), cell('gradeLabel'), cell('gradeCert'), kind);
        const row = { kind, gameId, name, setName: cell('set') || null, number: cell('number') || null, variant: cell('variant') || null, language: languageOf(gameId, cell('language')), condition,
          quantity, purchaseMinor, purchaseCurrency, purchaseDate, note: cell('note'), status: status === 'ordered' ? 'ordered' as const : 'active' as const, statusAt, ...grade };
        const keys = [...sourceColumns].flatMap(([source, index]) => { const externalId = (cells[index] ?? '').trim(); return externalId ? [{ source, externalId }] : []; });
        const parts = [kind, gameId, normalizeSearch(name), row.setName?.toLowerCase() ?? null, row.number && numberKey(row.number), row.variant, row.language, condition, quantity, purchaseMinor, purchaseCurrency,
          // Das Grading nur, wenn es gesetzt ist: Kennungen von Rohkarten bleiben, und ein späterer gegradeter Kauf gilt nicht als schon importiert (Spec Grading §4).
          purchaseDate, row.note, row.status, keys, ...(grade.gradeCompany ? [grade.gradeCompany, grade.gradeLabel, grade.gradeCert] : [])];
        // Zwei Bestellungen mit verschiedenem Datum sind zwei Zeilen (Gegenlesen #83). Nur das ausdrücklich gelieferte Datum zählt, sonst änderte das abgeleitete „heute“ die Kennung
        // beim nächsten Upload. Die Laufnummer zählt nur Zeilen derselben Identität, mit Datum getrennt von ohne, damit eine umsortierte Datei dieselben Kennungen ergibt.
        // `knownAs`: die Kennung vor dieser Regel, Laufnummer über alle Zeilen ohne Datum in der Kennung; sie kann schon im Konto stehen und gilt weiter.
        const dated = status === 'ordered' && cell('statusAt') ? statusAt : null;
        const knownAs = keyFor(legacyRunning, JSON.stringify(parts));
        parsed.push({ row, keys, key: keyFor(running, JSON.stringify(dated ? [...parts, { statusAt: dated }] : parts)), knownAs, hints: [], bySetNumber: true });
      } catch (error) {
        if (!(error instanceof RowError)) throw error;
        counts.errors++;
        if (errors.length < SHOWN_ERRORS) errors.push({ line, field: error.field, code: error.code });
      }
    }
    if (!opts.dryRun && !parsed.length && !counts.skippedStatus && !skippedRows) fail('CSV_NO_VALID_ROWS');
    const known = new Set(knownOrderKeys(scoped, parsed.flatMap(p => [p.key, p.knownAs])));
    const fresh = parsed.filter(p => !known.has(p.key) && !known.has(p.knownAs));
    counts.alreadyImported = parsed.length - fresh.length;
    if (pendingCount(scoped) + fresh.length > PENDING_MAX) fail('PENDING_FULL');
    const entries = duplicateEntries(scoped); const createdAt = now.toISOString(); const setCodes = new Map<string, Map<string, string[]>>();
    const codesOf = (gameId: string) => { let codes = setCodes.get(gameId); if (!codes) { codes = catalogSetCodes(db, gameId); setCodes.set(gameId, codes); } return codes; };
    const hints: CsvHints = { price: 0, proxy: 0, variant: 0 };
    for (const { row, keys, key, hints: rowHints, bySetNumber } of fresh) {
      const itemId = matchItem(db, row, keys, codesOf, bySetNumber);
      for (const hint of rowHints) hints[hint]++;
      const { near, hint } = duplicateCheck(entries, { ...row, itemId });
      counts.new++; if (near) counts.likelyDuplicate++; if (itemId) counts.matched++;
      if (opts.dryRun) continue;
      insertOrderPending(scoped, { ...row, id: ulid(), userId: scoped.userId, reason: near ? 'csv-likely-duplicate' : 'csv', category: null, folderId: null, openedFromEntryId: null, itemId,
        note: [row.note || null, hint].filter(Boolean).join('; ').slice(0, 500), createdAt });
      addOrderImportKey(scoped, key, createdAt);
    }
    return { status: opts.dryRun ? 'preview' as const : 'imported' as const, counts, errors, ignoredColumns, saleColumns, profile: foreign?.profile ?? null, skippedRows, hints };
  });
}

/** Eindeutiger Treffer im Katalog: Quell-Schlüssel einer Quelle des Spiels, sonst bei Karten Set-Code und Nummer, wo sie zuordnen dürfen (`bySetNumber`). */
function matchItem(db: NonNullable<UserContext['db']>, row: { kind: 'card' | 'sealed'; gameId: string; setName: string | null; number: string | null }, keys: { source: string; externalId: string }[], codesOf: (gameId: string) => Map<string, string[]>, bySetNumber: boolean): string | null {
  const sources = gameManifest(row.gameId).sources;
  for (const key of keys) {
    if (!Object.hasOwn(sources, key.source)) continue;
    const matches = catalogItemsByKey(db, { gameId: row.gameId, kind: row.kind, ...key });
    if (matches.length === 1) return matches[0].id;
  }
  if (!bySetNumber || row.kind !== 'card' || !row.setName || !row.number) return null;
  const setIds = codesOf(row.gameId).get(row.setName.toLowerCase()); if (!setIds) return null;
  const cards = catalogCardsByNumber(db, { gameId: row.gameId, setIds, number: row.number });
  return cards.length === 1 ? cards[0].id : null;
}
