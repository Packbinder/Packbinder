import { createReadStream, createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import type { ScopeEntry } from '../../src/core/pricing/store/import';

// Synthetische Preislisten für Größen- und Speichertests (Plan Preise T1.7): fester Zufallsstartwert, Wertfelder mit
// Verlauf (`trend`, `trend-foil`) und Referenzfelder nur in `price_current` (`avg7`, `avg30` und Foil). Keine echten Preise.
export const VALUE_FIELDS = ['trend', 'trend-foil'] as const;
export const REFERENCE_FIELDS = ['avg7', 'avg30', 'avg7-foil', 'avg30-foil'] as const;
const VALUE_OF: Record<string, string> = { avg7: 'trend', avg30: 'trend', 'avg7-foil': 'trend-foil', 'avg30-foil': 'trend-foil' };
/** Ausreißerprüfung wie im Betrieb (Manifest-Referenzen von Cardmarket, Standardschwelle). */
export const SCALE_OUTLIERS = { references: new Map([['trend', { base: 'avg30', confirm: 'avg7' }], ['trend-foil', { base: 'avg30-foil', confirm: 'avg7-foil' }]]), threshold: 0.5 };

/** Mulberry32: reproduzierbar je Startwert. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export type SyntheticList = {
  products: number; series: number; valueSeries: number;
  /** Umfang des Imports, erzeugt beim Durchlaufen (nichts davon bleibt im Heap). */
  scope(): Iterable<ScopeEntry>;
  /** Schreibt die Liste des Tages als NDJSON (`{"id":"…","f":{…}}` je Produkt) und gibt die Zahl der geänderten Reihen zurück. */
  writeDay(path: string, day: number): Promise<{ valueChanged: number; referenceChanged: number }>;
};

/**
 * Liste mit `products` Produkten und `series` Reihen, davon `valueSeries` Wertfeld-Reihen. Ab Tag 2 ändern sich je Tag
 * `valueRate` der Wertfeld-Reihen und `referenceRate` der Referenzreihen; `nullRate` der Wertfeld-Reihen ist an einem Tag NULL.
 */
export function syntheticList(opts: { products: number; series: number; valueSeries: number; seed: number; valueRate?: number; referenceRate?: number; nullRate?: number }): SyntheticList {
  const { products } = opts; const next = random(opts.seed);
  const valueRate = opts.valueRate ?? 0.33; const referenceRate = opts.referenceRate ?? 0.27; const nullRate = opts.nullRate ?? 0.005;
  // Felder schichtweise: jede Schicht deckt die ersten n Produkte ab.
  const layers = (fields: readonly string[], total: number) => { let left = total; return fields.map(field => { const n = Math.min(products, left); left -= n; return { field, n }; }).filter(l => l.n > 0); };
  const value = layers(VALUE_FIELDS, opts.valueSeries); const reference = layers(REFERENCE_FIELDS, opts.series - opts.valueSeries);
  const all = [...value.map(l => ({ ...l, history: true })), ...reference.map(l => ({ ...l, history: false }))];
  if (all.reduce((sum, l) => sum + l.n, 0) !== opts.series) throw Error('Reihen passen nicht zu den Produkten');
  // Referenzen beginnen beim Wert ihres Produkts und laufen dann eigenständig (wie Durchschnitte, die dem Trend folgen); so
  // bleibt die Ausreißerprüfung im Größentest bei einem kleinen Anteil auffälliger Reihen.
  const state: Int32Array[] = [];
  for (const l of all) {
    const k = all.findIndex(v => v.history && v.field === VALUE_OF[l.field]);
    state.push(Int32Array.from({ length: l.n }, (_, i) => k >= 0 && i < all[k].n ? state[k][i] : 50 + Math.floor(next() * 50_000)));
  }
  return {
    products, series: opts.series, valueSeries: opts.valueSeries,
    *scope() { for (const l of all) for (let i = 0; i < l.n; i++) yield { externalId: String(i + 1), field: l.field, history: l.history }; },
    async writeDay(path, day) {
      let valueChanged = 0; let referenceChanged = 0;
      const nulls = all.map(l => new Uint8Array(l.n));
      if (day > 1) {
        all.forEach((l, k) => {
          const values = state[k]; const rate = l.history ? valueRate : referenceRate;
          for (let i = 0; i < l.n; i++) {
            if (l.history && next() < nullRate) { nulls[k][i] = 1; continue; }
            if (next() < rate) { values[i] = Math.max(1, values[i] + (next() < 0.5 ? -1 : 1) * (1 + Math.floor(next() * 200))); if (l.history) valueChanged++; else referenceChanged++; }
          }
        });
      }
      const out = createWriteStream(path);
      for (let p = 0; p < products; p++) {
        const fields: Record<string, number | null> = {};
        all.forEach((l, k) => { if (p < l.n) fields[l.field] = nulls[k][p] ? null : state[k][p] / 100; });
        if (!out.write(`${JSON.stringify({ id: String(p + 1), f: fields })}\n`)) await once(out, 'drain');
      }
      out.end(); await once(out, 'finish');
      return { valueChanged, referenceChanged };
    },
  };
}

/** Liest eine NDJSON-Liste stromweise, wie der Quellenstrom im Worker. */
export async function* readList(path: string): AsyncIterable<{ id: string; f: Record<string, number | null> }> {
  for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) if (line) yield JSON.parse(line);
}

export const median = (values: number[]) => { const s = [...values].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
