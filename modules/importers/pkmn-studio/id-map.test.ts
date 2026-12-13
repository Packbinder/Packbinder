import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { buildIdMap, ID_MAP_FILE, learnSets, parseIdMap } from './id-map';

// Erfundene IDs; die echte Datei kommt aus scripts/pkmn-studio/build-id-map.ts (Plan U1).
// Auch Icognito-IDs mit ! und ? (pokemontcg.io) sind IDs.
const cards = [{ card: 'zz9-2', cm: 900002, set: 'zz9', number: '2' }, { card: 'zz9-1', cm: 900001, set: 'zz9', number: '1' }, { card: 'zz9-?', cm: 900003, set: 'zz9', number: '?' },
  // Karten ohne Cardmarket-ID tragen nur Set und Nummer (Nachtrag Abgleich §1).
  { card: 'zz8-TG01', set: 'zz8.5', number: 'TG01' }];
const sets = [{ pkmnSet: 'zz9', sets: ['packbinder-set-9'] }, { pkmnSet: 'zz8.5', sets: ['packbinder-set-8b', 'packbinder-set-8a'] }];
const products = [{ product: 12, cm: 800012, lang: 'EN' }, { product: 3, cm: 800003, lang: 'DE' }];
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('Zuordnungsdatei PKMN Studio (nur IDs)', () => {
  test('Bau ist sortiert und deterministisch, unabhängig von der Eingabereihenfolge', () => {
    const a = buildIdMap(cards, products, sets); const b = buildIdMap([...cards].reverse(), [...products].reverse(), [...sets].reverse());
    expect(hash(a)).toBe(hash(b));
    expect(gunzipSync(a).toString('utf8').trim().split('\n')).toEqual([
      '{"card":"zz8-TG01","set":"zz8.5","number":"TG01"}', '{"card":"zz9-1","cm":900001,"set":"zz9","number":"1"}', '{"card":"zz9-2","cm":900002,"set":"zz9","number":"2"}',
      '{"card":"zz9-?","cm":900003,"set":"zz9","number":"?"}', '{"pkmnSet":"zz8.5","sets":["packbinder-set-8a","packbinder-set-8b"]}', '{"pkmnSet":"zz9","sets":["packbinder-set-9"]}',
      '{"product":3,"cm":800003,"lang":"DE"}', '{"product":12,"cm":800012,"lang":"EN"}']);
  });
  test('Lesen liefert beide Abbildungen', () => {
    const map = parseIdMap(buildIdMap(cards, products, sets));
    expect(map.cards.get('zz9-1')).toBe(900001);
    expect(map.cards.has('zz8-TG01')).toBe(false);
    expect(map.prints?.get('zz8-TG01')).toEqual({ set: 'zz8.5', number: 'TG01' });
    expect(map.sets?.get('zz9')).toEqual(['packbinder-set-9']);
    expect(map.sets?.get('zz8.5')).toEqual(['packbinder-set-8a', 'packbinder-set-8b']);
    expect(map.products.get(12)).toEqual({ cm: 800012, lang: 'EN' });
  });
  test('weitere Felder, Namen oder Nicht-IDs werden abgelehnt', () => {
    expect(() => buildIdMap([{ card: 'zz9-1', cm: 1, name: 'Pikachu' } as never], [])).toThrow();
    expect(() => buildIdMap([{ card: 'Pikachu ex Promo mit Leerzeichen', cm: 1 }], [])).toThrow();
    expect(() => buildIdMap([], [{ product: 1, cm: 2, lang: 'Deutsch' }])).toThrow();
    expect(() => buildIdMap([{ card: 'zz9-1', cm: 1.5 }], [])).toThrow();
    expect(() => buildIdMap([{ card: 'zz9-1', cm: 1 }, { card: 'zz9-1', cm: 2 }], [])).toThrow();
    // Eine Karte braucht Cardmarket-ID oder Set und Nummer; Nummern und Sets sind nur IDs, keine Namen.
    expect(() => buildIdMap([{ card: 'zz9-1' }], [])).toThrow();
    expect(() => buildIdMap([{ card: 'zz9-1', set: 'zz9' }], [])).toThrow();
    expect(() => buildIdMap([{ card: 'zz9-1', set: 'zz9', number: 'Pikachu ex' }], [])).toThrow();
    expect(() => buildIdMap([{ card: 'zz9-1', set: 'Base Set', number: '1' }], [])).toThrow();
    expect(() => buildIdMap([], [], [{ pkmnSet: 'zz9', sets: ['Base Set'] }])).toThrow();
    expect(() => buildIdMap([], [], [{ pkmnSet: 'zz9', sets: [] }])).toThrow();
    expect(() => buildIdMap([], [], [{ pkmnSet: 'zz9', sets: ['a', 'a'] }])).toThrow();
    expect(() => buildIdMap([], [], [{ pkmnSet: 'zz9', sets: ['a'] }, { pkmnSet: 'zz9', sets: ['b'] }])).toThrow();
  });
  test('Lesen lehnt unsortierte oder doppelte Zeilen ab', () => {
    expect(() => parseIdMap(gzipSync('{"card":"zz9-2","cm":2}\n{"card":"zz9-1","cm":1}\n'))).toThrow();
    expect(() => parseIdMap(gzipSync('{"product":1,"cm":2,"lang":"DE","price":3}\n'))).toThrow();
  });
  // Gate: Die committete Datei enthält nur IDs in genau diesem Schema, sortiert und eindeutig.
  test('die committete Datei besteht das Schema', () => {
    const publicMirror = existsSync('MIRROR_SOURCE');
    const file = publicMirror ? fileURLToPath(new URL('./synthetic-id-map.jsonl.gz', import.meta.url)) : ID_MAP_FILE;
    const buffer = readFileSync(file); const map = parseIdMap(buffer);
    expect(map.cards.size).toBeGreaterThan(0); expect(map.products.size).toBeGreaterThan(0);
    if (!publicMirror) { expect(map.prints!.size).toBeGreaterThanOrEqual(20_000); expect(map.products.size).toBeGreaterThanOrEqual(2_000); }
    // Neu gebaut aus dem Gelesenen ergibt sich Byte für Byte dieselbe Datei.
    expect(map.prints?.size).toBeGreaterThanOrEqual(map.cards.size); expect(map.sets?.size).toBeGreaterThan(0);
    const ids = new Set([...map.cards.keys(), ...map.prints!.keys()]);
    const lines = [...ids].map(card => ({ card, ...(map.cards.has(card) && { cm: map.cards.get(card) }), ...map.prints!.get(card) }));
    expect(hash(buildIdMap(lines, [...map.products].map(([product, v]) => ({ product, ...v })), [...map.sets!].map(([pkmnSet, s]) => ({ pkmnSet, sets: s }))))).toBe(hash(buffer));
  });
});

// Nachtrag Abgleich §1 (Entscheid Orchestrator 29.10.2026): je PKMN-Set die Menge der Packbinder-Sets, in denen seine über Cardmarket-ID
// eindeutig getroffenen Karten liegen. Mehrdeutige Schlüssel und Treffer ohne Set zählen nicht.
describe('gelernte Set-Zuordnung', () => {
  // Katalognummern passen zur PKMN-Nummer der Karte (TCGdex schreibt führende Nullen).
  const hits: Record<number, { setId: string | null; number: string }[]> = {
    1: [{ setId: 'pb-a', number: '001' }], 2: [{ setId: 'pb-a', number: '002' }], 3: [{ setId: 'pb-a', number: '3' }, { setId: 'pb-b', number: '003' }],
    4: [{ setId: 'pb-b', number: '1' }], 5: [{ setId: 'pb-c', number: '2' }], 7: [{ setId: null, number: '2' }],
  };
  const lookup = (cm: number) => hits[cm] ?? [];
  test('ein Set, mehrere Sets, kein Treffer', () => {
    const learned = learnSets([
      // ein Set: zwei Treffer in pb-a, eine mehrdeutige Karte zählt nicht, eine ohne ID auch nicht
      { card: 'u-1', cm: 1, set: 'u', number: '1' }, { card: 'u-2', cm: 2, set: 'u', number: '2' }, { card: 'u-3', cm: 3, set: 'u', number: '3' },
      { card: 'u-4', set: 'u', number: '4' },
      // mehrere Sets: Treffer in zwei Packbinder-Sets (etwa Gallery als Unterset)
      { card: 'm-1', cm: 4, set: 'm', number: '1' }, { card: 'm-2', cm: 5, set: 'm', number: '2' },
      // kein Treffer: Cardmarket-ID ohne Katalogkarte, Karte ohne Set
      { card: 'n-1', cm: 6, set: 'n', number: '1' }, { card: 'n-2', cm: 7, set: 'n', number: '2' }, { card: 'o-1', set: 'o', number: '1' },
    ], lookup);
    expect(learned).toEqual([{ pkmnSet: 'm', sets: ['pb-b', 'pb-c'] }, { pkmnSet: 'u', sets: ['pb-a'] }]);
  });
  test('TCG-17: ein Treffer mit anderer Nummer lehrt kein fremdes Set; von mehreren Treffern zählt nur der mit passender Nummer', () => {
    const numbered: Record<number, { setId: string; number: string }[]> = {
      // `me4-62`-artig: die Cardmarket-ID trifft eine Karte mit Nummer 212 in einem fremden Set.
      10: [{ setId: 'pb-foreign', number: '212' }], 11: [{ setId: 'pb-me', number: '061' }],
      12: [{ setId: 'pb-foreign', number: '212' }, { setId: 'pb-me', number: '063' }],
    };
    const learned = learnSets([{ card: 'me-62', cm: 10, set: 'me', number: '62' }, { card: 'me-61', cm: 11, set: 'me', number: '61' },
      { card: 'me-63', cm: 12, set: 'me', number: '63' }], cm => numbered[cm] ?? []);
    expect(learned).toEqual([{ pkmnSet: 'me', sets: ['pb-me'] }]);
  });
});
