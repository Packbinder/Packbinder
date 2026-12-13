import { fail } from '../collection/rules';

// Kleiner CSV-Leser (Spec CSV §1): Trennzeichen `;` oder `,` aus der Kopfzeile, Anführungszeichen mit verdoppeltem Anführungszeichen,
// Zeilenumbruch im Feld, BOM. Eine Zeile zählt mit der Nummer, in der sie beginnt; leere Zeilen fehlen und zählen weiter mit.
// Spec Fremd-Import §2: eine erste Zeile `sep=,` oder `sep=;` legt das Trennzeichen fest und zählt als Zeile 1, nicht als Kopfzeile.
export type CsvRow = { line: number; cells: string[] };
export type ParsedCsv = { header: string[]; rows: CsvRow[] };

/**
 * Text der Datei (Spec Fremd-Import §2): UTF-8 mit oder ohne BOM, UTF-16LE und UTF-16BE mit BOM, UTF-16LE ohne BOM an Null-Bytes an den
 * ungeraden Stellen der ersten Bytes erkannt. Fehlerhafter Text ist eine ungültige Datei; die BOM bleibt für `parseCsv` stehen.
 */
export function decodeCsv(body: Uint8Array): string {
  const head = body.subarray(0, 64);
  const encoding = body[0] === 0xff && body[1] === 0xfe ? 'utf-16le' : body[0] === 0xfe && body[1] === 0xff ? 'utf-16be'
    : head.some((byte, i) => i % 2 === 1 && byte === 0) && !head.some((byte, i) => i % 2 === 0 && byte === 0) ? 'utf-16le' : 'utf-8';
  try { return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(body); } catch { return fail('CSV_INVALID'); }
}
const PREAMBLE = /^"?sep=([;,])"?(?:\r\n|\r|\n|$)/;

/** Trennzeichen aus der ersten nicht leeren Zeile, außerhalb von Anführungszeichen gezählt; bei Gleichstand `;`. */
function delimiterOf(text: string): ';' | ',' {
  let semicolons = 0; let commas = 0; let quoted = false; let seen = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) { if (seen) break; }
    else if (!quoted && char === ';') { semicolons++; seen = true; }
    else if (!quoted && char === ',') { commas++; seen = true; }
    else if (char.trim()) seen = true;
  }
  return commas > semicolons ? ',' : ';';
}

/** `maxRows`: Zeilen ohne Kopfzeile; darüber bricht das Lesen sofort ab (`CSV_TOO_MANY_LINES`), damit eine Datei voller kurzer Zeilen nicht erst ganz im Speicher liegt. */
export function parseCsv(input: string, maxRows = Number.POSITIVE_INFINITY): ParsedCsv {
  const unmarked = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const preamble = PREAMBLE.exec(unmarked);
  const text = preamble ? unmarked.slice(preamble[0].length) : unmarked;
  const delimiter = preamble ? preamble[1] as ';' | ',' : delimiterOf(text);
  const records: CsvRow[] = [];
  const first = preamble ? 2 : 1;
  let cells: string[] = []; let cell = ''; let quoted = false; let line = first; let start = first;
  const endRecord = () => {
    cells.push(cell); cell = '';
    if (cells.some(value => value.trim())) {
      records.push({ line: start, cells });
      if (records.length > maxRows + 1) fail('CSV_TOO_MANY_LINES');
    }
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else { if (char === '\n') line++; cell += char; }
    } else if (char === '"' && !cell) quoted = true;
    else if (char === delimiter) { cells.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRecord(); line++; start = line;
    } else cell += char;
  }
  if (quoted) fail('CSV_INVALID');
  endRecord();
  const [head, ...rows] = records;
  return { header: head?.cells ?? [], rows };
}

// Formelschutz des eigenen Exports (CSV-Injection, Security-Check Durchgang 3), umkehrbar für den eigenen Import. Ein Programm mit anderem Trennzeichen
// beginnt ein Feld am Zellanfang und nach jedem `,`, `;`, Tab und Zeilenumbruch, wobei Anführungszeichen davor den Feldinhalt nicht schützen. An jeder
// solchen Stelle (nach Anführungszeichen) steht vor `=`, `+`, `-`, `@`, Tab, CR und vor einem `'` ein `'`; der Import nimmt genau dieses wieder heraus.
const FIELD_BREAK = new Set([',', ';', '\t', '\r', '\n']);
const PROTECTED = new Set(['=', '+', '-', '@', '\t', '\r', "'"]);
function walkFieldStarts(text: string, atStart: (i: number) => number): string {
  let out = ''; let start = true; let i = 0;
  while (i < text.length) {
    if (start) {
      while (text[i] === '"') { out += '"'; i++; }
      start = false;
      const skip = atStart(i); if (skip < 0) out += "'"; else i += skip;
      if (i >= text.length) break;
    }
    out += text[i]; if (FIELD_BREAK.has(text[i])) start = true; i++;
  }
  return out;
}
/** Text einer Zelle für den Export: `'` vor jedem geschützten Zeichen an einem möglichen Feldanfang. */
export function protectCell(text: string): string {
  return walkFieldStarts(text, i => i < text.length && PROTECTED.has(text[i]) ? -1 : 0);
}
/** Umkehrung von `protectCell` für den eigenen Import: das `'` vor einem geschützten Zeichen an einem möglichen Feldanfang fällt weg. */
export function unprotectCell(text: string): string {
  return walkFieldStarts(text, i => text[i] === "'" && i + 1 < text.length && PROTECTED.has(text[i + 1]) ? 1 : 0);
}
