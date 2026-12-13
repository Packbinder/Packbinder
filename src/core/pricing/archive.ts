import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { z } from 'zod';
import { openArchiveGapWrite, archiveGapFirst, rememberArchiveGapFirst, archiveGapDays, archiveGapSeries, archiveHasSeries, archiveRunDays, archiveSnapshot, archiveState, beginArchive, finishArchive, firstOwnDay, lastArchiveDay, openArchiveStage, ownRunDays, writeArchiveBatch, type ArchiveSeries, type StagedPoint } from '../db/prices/archive';
import { dayNumber, dayString } from '../db/prices/day';
import { openPriceFileRead, openPriceFileWrite, priceFilePath, type PriceDb } from '../db/prices/file';
import { sourceModules } from '../modules/sources';
import { calendarDay } from './day';
import { priceMinor } from './store/import';

// Allgemeiner Archiv-Import (Spec Umzug §3, Plan A1): Tagespunkte einer fremden Preis-Historie werden zu Änderungspunkten
// der Preisdatei, nur für Tage bis zur dauerhaften Archivgrenze je Spiel und Quelle. Die Zuordnung Archivzeile → Reihe liefert
// ein Importer-Modul (`PriceArchiveMapping`); für eine weitere Quelle kommt nur eine Zuordnung dazu, kein neuer Importweg.

/** Eine Zeile des Archivs (Spalten von `price_history` aus PKMN Studio); leere Felder sind `null`. */
export type ArchiveRow = { itemId: string; itemType: string; price: number; currency: string | null; source: string | null; priceType: string | null; variant: string | null };
/** Ziel einer Archivzeile: Reihe (externe ID und Feld der Quelle) der Art `group` (etwa Karten, Sealed; ohne Angabe eine Art) oder
 * übersprungen mit Grund (gezählt). Beobachtungstage gelten je Art. */
export type ArchiveTarget = { externalId: string; field: string; group?: string } | { skip: string };
export type ArchiveKeyLookup = (key: { source: string; externalId: string; variant: string; field: string }) => { externalId: string; field: string } | { skip: 'unmapped' | 'ambiguous-id' };
/** Nummern der Katalogkarten des Spiels mit diesem Quellschlüssel (TCG-17: Zuordnungen prüfen damit fremde IDs gegen die eigene Nummer). */
export type ArchiveCardNumbers = (key: { source: string; externalId: string }) => (string | null)[];
export type ArchiveMapper = (row: ArchiveRow) => ArchiveTarget;
/** `shadows`: Punkte von `field`, die am selben Tag nur den Wert von `shadow` derselben ID wiederholen, sind keine eigene Beobachtung
 * (etwa ein ersetzter Normal-Wert) und werden als `reason` gezählt und verworfen. */
export type PriceArchiveMapping = { gameId: string; source: string; mapper(lookup?: ArchiveKeyLookup, cardNumbers?: ArchiveCardNumbers): ArchiveMapper; shadows?: readonly { field: string; shadow: string; reason: string }[] };
export type ArchiveResult = {
  status: 'imported' | 'dry-run' | 'already-imported' | 'empty'; game: string; source: string;
  /** Letzter Archivtag (Archivgrenze). */ boundary: string;
  /** Datenzeilen der Datei. */ rows: number;
  /** Zeilen je Grund, nicht übernommen. */ skipped: Record<string, number>;
  /** Tagespunkte nach dem Zusammenfassen gleicher Tage, ohne Tage eigener Abrufe und ohne Schattenpunkte (`skipped`, als Punkte gezählt). */ points: number;
  /** Zeilen, die ein später geschriebener Punkt desselben Tages ersetzt hat. */ duplicates: number;
  /** Punkte an Tagen mit eigenem Abruf (eigene Daten gehen vor). */ ownRunPoints: number;
  /** Archivtage (`import_run` mit Kennzeichen). */ days: number;
  series: number;
  /** In diesem Lauf geschrieben (beim Probelauf: zu schreiben). */ written: { series: number; changes: number; periods: number };
};
/** Nur Ausgabe des Befehls, nie der Oberfläche. */
export type ArchiveErrorCode = 'ARCHIVE_GAP_STATE' | 'ARCHIVE_HEADER' | 'ARCHIVE_FIELD' | 'ARCHIVE_GROUP' | 'ARCHIVE_DONE' | 'ARCHIVE_OTHER_FILE' | 'ARCHIVE_PRICE_FILE' | 'ARCHIVE_SOURCE' | 'ARCHIVE_OVERLAP';
export class ArchiveError extends Error {
  constructor(readonly code: ArchiveErrorCode, message: string) { super(message); this.name = 'ArchiveError'; }
}

const COLUMNS = ['item_id', 'item_type', 'price', 'currency', 'source', 'price_type', 'variant', 'snapshot_date', 'recorded_at'] as const;
// Zeitstempel mit Zone wie aus PostgreSQL (`2026-07-05 14:03:12.123456+02`) oder ISO 8601; Mikrosekunden bleiben für „zuletzt geschrieben“.
const STAMP = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/;
function micros(text: string): number | null {
  const m = STAMP.exec(text); if (!m) return null;
  const [, y, mo, d, h, mi, s, frac = '', zone] = m;
  const offset = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + (zone.length > 3 ? Number(zone.slice(-2)) : 0));
  const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) - offset * 60_000;
  const check = new Date(ms + offset * 60_000);
  if (!Number.isFinite(ms) || check.getUTCDate() !== +d || check.getUTCMonth() !== +mo - 1 || +h > 23 || +mi > 59 || +s > 59) return null;
  return ms * 1000 + Number(frac.padEnd(6, '0'));
}
const text = z.string().max(200).nullable();
const rowSchema = z.object({
  item_id: z.string().min(1).max(128), item_type: z.string().min(1).max(64), price: z.string().regex(/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/).transform(Number),
  currency: text, source: text, price_type: text, variant: text, snapshot_date: z.string().nullable(), recorded_at: z.string(),
});
/** Eine CSV-Zeile (RFC 4180 ohne Zeilenumbrüche in Feldern); leer und ohne Anführungszeichen ist `null` wie bei PostgreSQL. */
function splitCsv(line: string): (string | null)[] | null {
  const out: (string | null)[] = []; let i = 0;
  for (;;) {
    if (line[i] === '"') {
      let value = ''; i++;
      for (;;) {
        const end = line.indexOf('"', i); if (end < 0) return null;
        value += line.slice(i, end);
        if (line[end + 1] === '"') { value += '"'; i = end + 2; continue; }
        i = end + 1; break;
      }
      out.push(value);
      if (i === line.length) return out;
      if (line[i] !== ',') return null;
      i++;
    } else {
      const end = line.indexOf(',', i);
      const value = end < 0 ? line.slice(i) : line.slice(i, end);
      if (value.includes('"')) return null;
      out.push(value === '' ? null : value);
      if (end < 0) return out;
      i = end + 1;
    }
  }
}
async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
async function* csvLines(file: string): AsyncGenerator<string> {
  const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) if (line !== '') yield line;
}
/** Kalendertag in der Zeitzone der Instanz, je Viertelstunde zwischengespeichert (alle Zonen haben Viertelstunden-Abstände). */
function dayOf(timezone: string): (us: number) => string {
  const cache = new Map<number, string>();
  return us => {
    const slot = Math.floor(us / 900_000_000); let day = cache.get(slot);
    if (!day) { day = calendarDay(new Date(slot * 900_000), timezone); cache.set(slot, day); }
    return day;
  };
}

/** Zeiträume und Änderungspunkte einer Reihe (Entscheid Orchestrator zu Teil 2): ab ihrem ersten Punkt ist die Reihe an jedem
 * Beobachtungstag ihrer Art abgedeckt (`observed[i]` für `runDays[i]`), der letzte Wert gilt bis zum nächsten Punkt fort. Ein Archivtag
 * ohne Punkt dieser Art beendet den Zeitraum, nach dem letzten Archivtag endet er am Tag danach. Jeder Zeitraum beginnt mit einem Punkt
 * (fortgeschriebener Wert), sonst nur Änderungen. */
export function archiveSeries(points: StagedPoint[], runDays: number[], index: Map<number, number>, observed: boolean[]): Omit<ArchiveSeries, 'externalId' | 'field'> {
  const periods: ArchiveSeries['periods'] = []; const rows: StagedPoint[] = [];
  let open = false; let value = 0; let next = 0;
  for (let i = index.get(points[0].day)!; i < runDays.length; i++) {
    const day = runDays[i];
    if (!observed[i]) { if (open) { periods[periods.length - 1].to = day; open = false; } continue; }
    const minor = points[next]?.day === day ? points[next++].minor : value;
    if (!open) { periods.push({ from: day, to: day }); rows.push({ day, minor }); open = true; }
    else if (minor !== value) rows.push({ day, minor });
    value = minor;
  }
  if (open) periods[periods.length - 1].to = runDays[runDays.length - 1] + 1;
  return { periods, rows };
}

export type ArchiveImportInput = {
  mapping: PriceArchiveMapping; lookup?: ArchiveKeyLookup; cardNumbers?: ArchiveCardNumbers; file: string; timezone: string; now?: Date; dryRun?: boolean;
  /** Reihen je Transaktion (Standard 500). */ batchSeries?: number;
  /** Nur Tests: nach jedem geschriebenen Stapel (Abbruch und Wiederanlauf). */ onBatch?: (written: number) => void;
};
/**
 * Archiv in die Preisdatei des Spiels. Erst wird die ganze Datei gelesen und gestaged (ohne Schreiben), dann schreibt der Import
 * Archivgrenze und Archivtage und danach ganze Reihen in Stapeln; ein abgebrochener Lauf setzt mit derselben Datei hinter der letzten
 * vollständigen Reihe fort. Eine abgeschlossene Datei wird nicht wiederholt; Folgedateien ergänzen nur Tage nach dem bisherigen Archivende.
 * Läuft nur bei gestoppter App (Aufrufer hält die Instanzsperre).
 */
export async function importPriceArchive(pricesDir: string, input: ArchiveImportInput): Promise<ArchiveResult> {
  const { mapping } = input; const source = sourceModules().find(s => s.id === mapping.source);
  const currency = source?.currency;
  if (!source || !currency) throw new ArchiveError('ARCHIVE_SOURCE', `Keine Preisquelle: ${mapping.source}`);
  const fields = source.capabilities.prices.fields;
  const fileSha256 = await sha256(input.file);
  // Vorprüfung nur lesend: Schreibverbindung (und damit Anlegen oder Umbau v3 → v4) erst, wenn übernehmbare Punkte feststehen.
  let db: PriceDb | null = openPriceFileRead(pricesDir, mapping.gameId);
  if (!db && existsSync(priceFilePath(pricesDir, mapping.gameId))) throw new ArchiveError('ARCHIVE_PRICE_FILE', 'Preisdatei nicht lesbar');
  const stage = openArchiveStage();
  try {
    const state = db && archiveState(db, mapping.source);
    const base = { game: mapping.gameId, source: mapping.source };
    if (state?.status === 'done' && state.fileSha256 === fileSha256) {
      return { ...JSON.parse(state.result!) as ArchiveResult, status: 'already-imported' };
    }
    if (state?.status === 'running' && state.fileSha256 !== fileSha256) throw new ArchiveError('ARCHIVE_OTHER_FILE', 'Ein begonnener Archiv-Import dieser Quelle läuft mit einer anderen Datei');
    const afterDay = state?.status === 'running' ? state.afterDay : state && db ? lastArchiveDay(db, mapping.source) : null;
    const now = input.now ?? new Date(); const today = calendarDay(now, input.timezone);
    const firstOwn = !state && db ? firstOwnDay(db, mapping.source) : null;
    const boundary = state?.lastDay ?? dayString((firstOwn ? dayNumber(firstOwn) : dayNumber(today)) - 1);

    const resumeSnapshot = state?.status === 'running' && db ? archiveSnapshot(db, mapping.source) : null;
    const newSeries = new Set(resumeSnapshot?.newSeries ?? []);
    const knownSeries = new Map<string, boolean>();
    const runSnapshot = resumeSnapshot?.runDays ?? (db ? archiveRunDays(db, mapping.source) : []);
    const existingDays = new Set(runSnapshot); const firstRun = runSnapshot[0];
    const isNew = (externalId: string, field: string) => {
      const key = JSON.stringify([externalId,field]);
      if (resumeSnapshot) return newSeries.has(key);
      if (!knownSeries.has(key)) {
        const fresh = !db || !archiveHasSeries(db, mapping.source, currency, externalId, field, boundary);
        knownSeries.set(key,fresh); if (fresh) newSeries.add(key);
      }
      return knownSeries.get(key)!;
    };
    // 1. Lesen und Stagen: jede Zeile landet als Tagespunkt oder wird mit Grund gezählt.
    const skipped: Record<string, number> = {}; const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
    const map = mapping.mapper(input.lookup, input.cardNumbers); const day = dayOf(input.timezone);
    let header: number[] | null = null; let width = 0; let rows = 0; let staged = 0;
    for await (const line of csvLines(input.file)) {
      if (!header) {
        const names = splitCsv(line.replace(/^﻿/, '')) ?? [];
        header = COLUMNS.map(c => names.indexOf(c)); width = names.length;
        if (header.some(i => i < 0)) throw new ArchiveError('ARCHIVE_HEADER', `Spalten fehlen: ${COLUMNS.filter((_, i) => header![i] < 0).join(', ')}`);
        continue;
      }
      rows++;
      const cells = splitCsv(line.endsWith('\r') ? line.slice(0, -1) : line);
      if (!cells || cells.length !== width) { skip('invalid'); continue; }
      const parsed = rowSchema.safeParse(Object.fromEntries(COLUMNS.map((c, i) => [c, cells[header![i]]])));
      const recorded = parsed.success ? micros(parsed.data.recorded_at) : null;
      const snapshot = parsed.success && parsed.data.snapshot_date !== null ? micros(parsed.data.snapshot_date) : null;
      if (!parsed.success || recorded === null || !Number.isFinite(parsed.data.price) || (parsed.data.snapshot_date !== null && snapshot === null)) { skip('invalid'); continue; }
      const row = parsed.data;
      const target = map({ itemId: row.item_id, itemType: row.item_type, price: row.price, currency: row.currency, source: row.source, priceType: row.price_type, variant: row.variant });
      if ('skip' in target) { skip(target.skip); continue; }
      const field = fields[target.field];
      if (!field) throw new ArchiveError('ARCHIVE_FIELD', `Feld ${target.field} gehört nicht zur Quelle ${mapping.source}`);
      if (snapshot === null) { skip('no-date'); continue; }
      const minor = priceMinor(row.price);
      if (minor === null) { skip('no-price'); continue; }
      if (row.currency !== field.currency) { skip('currency'); continue; }
      const pointDay = day(snapshot);
      const fresh = isNew(target.externalId,target.field);
      if (afterDay && pointDay <= afterDay && !fresh) { skip('already-archived'); continue; }
      if (pointDay > boundary) { skip('after-boundary'); continue; }
      if (afterDay && fresh && firstRun && pointDay >= firstRun && !existingDays.has(pointDay)) { skip('no-run-day'); continue; }
      stage.add(target.externalId, target.field, target.group ?? '', dayNumber(pointDay), minor, recorded, rows); staged++;
    }
    if (!header) throw new ArchiveError('ARCHIVE_HEADER', 'Datei ohne Kopfzeile');
    stage.flush();
    const unique = stage.count();
    // Eigene Abrufe gehen vor: an ihren Tagen schreibt das Archiv nichts.
    const ownRunPoints = db ? stage.removeDays(ownRunDays(db, mapping.source, boundary).map(dayNumber)) : 0;
    let shadowed = 0;
    for (const s of mapping.shadows ?? []) { const n = stage.removeShadowed(s.field, s.shadow); shadowed += n; if (n) skipped[s.reason] = (skipped[s.reason] ?? 0) + n; }
    if (stage.mixedGroups()) throw new ArchiveError('ARCHIVE_GROUP', 'Eine Reihe hat Punkte verschiedener Arten');
    const runDays = stage.days(); const index = new Map(runDays.map((d, i) => [d, i]));
    const observed = new Map([...stage.groupDays()].map(([group, days]) => { const set = new Set(days); return [group, runDays.map(d => set.has(d))]; }));
    const counts = { rows, skipped, points: unique - ownRunPoints - shadowed, duplicates: staged - unique, ownRunPoints, days: runDays.length };
    const series = stage.seriesCount();
    if (!runDays.length) return { status: 'empty', ...base, boundary, ...counts, series, written: { series: 0, changes: 0, periods: 0 } };

    // 2. Schreiben (Probelauf: nur rechnen): Archivgrenze und Archivtage, dann ganze Reihen je Stapel.
    if (!input.dryRun) { db?.close(); db = null; db = openPriceFileWrite(pricesDir, mapping.gameId); }
    if (!input.dryRun) beginArchive(db!, { source: mapping.source, lastDay: boundary, setAt: now.toISOString(), fileSha256, days: runDays.map(dayString), afterDay, snapshot: {newSeries:[...newSeries],runDays:runSnapshot} });
    const written = { series: 0, changes: 0, periods: 0 }; let cursor = state?.status === 'running' ? state.cursor : null;
    for (;;) {
      const keys = stage.seriesAfter(cursor, input.batchSeries ?? 500); if (!keys.length) break;
      const batch = keys.map(([externalId, field]) => ({ externalId, field, ...archiveSeries(stage.points(externalId, field), runDays, index, observed.get(stage.group(externalId, field))!) }));
      cursor = keys[keys.length - 1];
      if (!input.dryRun) writeArchiveBatch(db!, { source: mapping.source, currency, series: batch, cursor });
      for (const s of batch) { written.series++; written.changes += s.rows.length; written.periods += s.periods.length; }
      if (!input.dryRun) input.onBatch?.(written.series);
    }
    const result: ArchiveResult = { status: input.dryRun ? 'dry-run' : 'imported', ...base, boundary, ...counts, series, written };
    if (!input.dryRun) finishArchive(db!, mapping.source, result);
    return result;
  } finally { stage.close(); db?.close(); }
}

/** Product gaps after G, only once the first own day F is older than the latest source run L.
 * Uses no archive progress/state writes; committed series themselves are the restart marker. */
export async function importPriceArchiveGap(pricesDir: string, input: ArchiveImportInput): Promise<ArchiveResult> {
  const { mapping } = input;
  const source = sourceModules().find(s => s.id === mapping.source);
  if (!source?.currency) throw new ArchiveError('ARCHIVE_SOURCE', `Keine Preisquelle: ${mapping.source}`);
  let db = openPriceFileRead(pricesDir, mapping.gameId);
  const stage = openArchiveStage();
  try {
    const state = db && archiveState(db, mapping.source);
    if (!db || state?.status !== 'done') throw new ArchiveError('ARCHIVE_GAP_STATE', 'Lückenmodus braucht ein abgeschlossenes Archiv');
    const boundary = dayNumber(state.lastDay);
    const firstOwn = archiveGapFirst(db,mapping.source);
    const {latest,ok} = archiveGapDays(db,mapping.source); const okSet = new Set(ok);
    const skipped: Record<string,number> = {};
    const skip = (reason: string, count = 1) => { skipped[reason] = (skipped[reason] ?? 0) + count; };
    const map = mapping.mapper(input.lookup,input.cardNumbers); const day = dayOf(input.timezone);
    let header: number[] | null = null; let width = 0; let rows = 0; let staged = 0;
    for await (const line of csvLines(input.file)) {
      if (!header) {
        const names = splitCsv(line.replace(/^﻿/, '')) ?? [];
        header = COLUMNS.map(c => names.indexOf(c)); width = names.length;
        if (header.some(i => i < 0)) throw new ArchiveError('ARCHIVE_HEADER', 'Spalten fehlen');
        continue;
      }
      rows++;
      const cells = splitCsv(line.endsWith('\r') ? line.slice(0,-1) : line);
      if (!cells || cells.length !== width) { skip('invalid'); continue; }
      const parsed = rowSchema.safeParse(Object.fromEntries(COLUMNS.map((c,i) => [c,cells[header![i]]])));
      const recorded = parsed.success ? micros(parsed.data.recorded_at) : null;
      const snapshot = parsed.success && parsed.data.snapshot_date !== null ? micros(parsed.data.snapshot_date) : null;
      if (!parsed.success || recorded === null || !Number.isFinite(parsed.data.price) || (parsed.data.snapshot_date !== null && snapshot === null)) { skip('invalid'); continue; }
      const row = parsed.data;
      const target = map({itemId:row.item_id,itemType:row.item_type,price:row.price,currency:row.currency,source:row.source,priceType:row.price_type,variant:row.variant});
      if ('skip' in target) { skip(target.skip); continue; }
      if (target.group !== 'sealed') { skip('gap-not-sealed'); continue; }
      const field = source.capabilities.prices.fields[target.field];
      if (!field) throw new ArchiveError('ARCHIVE_FIELD', 'Feld gehört nicht zur Quelle');
      if (snapshot === null) { skip('no-date'); continue; }
      const minor = priceMinor(row.price);
      if (minor === null) { skip('no-price'); continue; }
      if (row.currency !== field.currency) { skip('currency'); continue; }
      stage.add(target.externalId,target.field,'sealed',dayNumber(day(snapshot)),minor,recorded,rows); staged++;
    }
    if (!header) throw new ArchiveError('ARCHIVE_HEADER', 'Datei ohne Kopfzeile');
    stage.flush();
    const unique = stage.count();
    const observedDays = new Set(stage.days().filter(d => d > boundary && okSet.has(d)));
    const eligible = new Map<string,number>();
    let cursor: [string,string] | null = null; let points = 0;
    // All series decisions precede the first write, including dry runs.
    for (;;) {
      const keys = stage.seriesAfter(cursor,input.batchSeries ?? 500); if (!keys.length) break;
      for (const [externalId,field] of keys) {
        const data = stage.points(externalId,field);
        const {first,filled} = archiveGapSeries(db,mapping.source,source.currency,externalId,field,boundary,firstOwn[JSON.stringify([externalId,field])]);
        if (first !== null) firstOwn[JSON.stringify([externalId,field])] = first;
        const reason = first === null ? 'gap-no-own-day' : !latest || first >= dayNumber(latest) ? 'gap-latest-day' : filled ? 'gap-filled' : null;
        if (reason) { skip(reason,data.length); continue; }
        const accepted = data.filter(p => {
          if (p.day <= boundary || p.day >= first!) { skip('gap-outside'); return false; }
          if (!okSet.has(p.day)) { skip('no-run-day'); return false; }
          return true;
        });
        if (!accepted.length) continue;
        eligible.set(JSON.stringify([externalId,field]),first!); points += accepted.length;
      }
      cursor = keys.at(-1)!;
    }
    const written = {series:0,changes:0,periods:0};
    if (eligible.size && !input.dryRun) {
      db.close();
      // Existing validated file only: no schema upgrade, meta initialization or repair on this path.
      db = openArchiveGapWrite(pricesDir,mapping.gameId);
      rememberArchiveGapFirst(db,mapping.source,firstOwn);
    }
    cursor = null;
    for (;;) {
      const keys = stage.seriesAfter(cursor,input.batchSeries ?? 500); if (!keys.length) break;
      const batch: ArchiveSeries[] = [];
      for (const [externalId,field] of keys) {
        const first = eligible.get(JSON.stringify([externalId,field])); if (first === undefined) continue;
        const runDays = ok.filter(d => d > boundary && d < first);
        const data = stage.points(externalId,field).filter(p => p.day > boundary && p.day < first && okSet.has(p.day));
        const series = archiveSeries(data,runDays,new Map(runDays.map((d,i)=>[d,i])),runDays.map(d=>observedDays.has(d)));
        // The export guarantees a fetch at/after F; unchanged prices need no final daily point.
        series.periods[series.periods.length - 1].to = first;
        batch.push({externalId,field,...series});
      }
      cursor = keys.at(-1)!;
      if (!batch.length) continue;
      if (!input.dryRun) writeArchiveBatch(db,{source:mapping.source,currency:source.currency,series:batch});
      for (const s of batch) { written.series++; written.changes += s.rows.length; written.periods += s.periods.length; }
      if (!input.dryRun) input.onBatch?.(written.series);
    }
    return {status:input.dryRun ? 'dry-run' : written.series ? 'imported' : 'empty',game:mapping.gameId,source:mapping.source,boundary:state.lastDay,
      rows,skipped,points,duplicates:staged-unique,ownRunPoints:0,days:observedDays.size,series:eligible.size,written};
  } finally { stage.close(); db?.close(); }
}
