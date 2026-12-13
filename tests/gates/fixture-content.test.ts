import { globSync, readFileSync, statSync } from 'node:fs';
import { expect, test } from 'vitest';
import { forbiddenContent, forbiddenFixtureSource } from './fixture-content-rules';
import { gameModules } from '../../src/core/modules/games';
test('module and contract fixtures contain no images or prices', () => {
  const files = [...globSync('modules/games/*/fixtures/**/*'), ...globSync('tests/contract/fixtures/**/*')].filter(p => statSync(p).isFile());
  expect(files.flatMap(p => forbiddenFixtureSource(readFileSync(p, 'utf8'), p).map(e => `${p}: ${e}`))).toEqual([]);
});
test('nested prohibited keys and image URLs are detected', () => {
  expect(forbiddenContent({ child: { pricing: 1 }, url: 'https://example.test/a.webp?x=1' }).length).toBe(2);
});
test('inline TypeScript fixture keys and image URLs are detected', () => {
  expect(forbiddenFixtureSource("export const fixture = { child: { ['price']: 1 }, url: 'https://example.test/a.svg' };", 'fixture.ts')).toHaveLength(2);
});
test('Lorcana fixtures permit only synthetic names and no card texts in JSON or TypeScript', () => {
  const path = 'modules/games/lorcana/fixtures/test.json';
  expect(forbiddenFixtureSource(JSON.stringify({ cards: [{ id: 436, fullName: 'NotSynthetic', abilities: [] }] }), path)).toHaveLength(2);
  expect(forbiddenFixtureSource(JSON.stringify({ cards: [{ id: 436, fullName: 'Synthetic EN', number: 4 }] }), path)).toEqual([]);
  expect(forbiddenFixtureSource("export const fixture = { ['fullName']: 'NotSynthetic', story: 'Synthetic story' };", path.replace('.json', '.ts'))).toHaveLength(2);
  expect(forbiddenFixtureSource(JSON.stringify({ nested: { fullText: 'Synthetic text', flavorText: 'Synthetic text' } }), path)).toHaveLength(2);
});

test.each(['baseName', 'version'])('Lorcana %s must be synthetic in JSON and TypeScript fixtures', field => {
  const path = 'modules/games/lorcana/fixtures/test';
  expect(forbiddenFixtureSource(JSON.stringify({ nested: { [field]: 'NotSynthetic' } }), `${path}.json`)).toHaveLength(1);
  expect(forbiddenFixtureSource(`export const fixture = { ['${field}']: 'NotSynthetic' };`, `${path}.ts`)).toHaveLength(1);
  expect(forbiddenFixtureSource(JSON.stringify({ [field]: 'Synthetic EN' }), `${path}.json`)).toEqual([]);
  expect(forbiddenFixtureSource(`export const fixture = { ${field}: 'Synthetic EN' };`, `${path}.ts`)).toEqual([]);
});

test('source URL fixtures contain only paths, names and identifiers', () => {
  const allowed = ['url', 'name', 'idProduct', 'categoryName', 'candidateId'];
  for (const path of globSync('modules/sources/*/fixtures/urls/*.json')) {
    const text = readFileSync(path, 'utf8'); expect(forbiddenFixtureSource(text, path)).toEqual([]);
    for (const row of JSON.parse(text) as Record<string, unknown>[]) {
      expect(Object.keys(row).every(key => allowed.includes(key))).toBe(true);
      expect(Object.values(row).every(value => typeof value === 'string' || value === null)).toBe(true);
    }
  }
});
test('recorded price fixtures contain only synthetic numeric prices, preserved identifiers and no images', () => {
  for (const path of globSync('modules/sources/*/fixtures/prices/*.json')) {
    const text = readFileSync(path, 'utf8'); expect(forbiddenFixtureSource(text, path)).toEqual([]);
    const data = JSON.parse(text) as { priceGuides: Record<string, unknown>[] };
    for (const row of data.priceGuides) for (const [field, value] of Object.entries(row)) {
      if (field === 'idProduct' || field === 'idCategory') expect(Number.isSafeInteger(value)).toBe(true);
      else expect(SYNTHETIC).toContain(value);
    }
  }
});
// Folge des Recorders (`syntheticGuide`): je Zeile 1.23, 2.34, … für die n-te Zahl; 0 und null bleiben.
const SYNTHETIC = [null, 0, ...Array.from({ length: 16 }, (_, n) => Number((1.23 + n * 1.11).toFixed(2)))];
test('a recorded Cardmarket fixture covers every reference field the manifests name (T2.0)', () => {
  const recorded = new Set(globSync('modules/sources/cardmarket/fixtures/prices/*.json').flatMap(path =>
    (JSON.parse(readFileSync(path, 'utf8')) as { priceGuides: Record<string, unknown>[] }).priceGuides.flatMap(row => Object.entries(row).filter(([, v]) => typeof v === 'number' && v > 0).map(([k]) => k))));
  const named = gameModules().flatMap(g => g.manifest.priceReferences.filter(r => r.source === 'cardmarket').flatMap(r => [r.base, r.confirm ?? r.base]));
  expect(named.length).toBeGreaterThan(0);
  expect(named.filter(field => !recorded.has(field))).toEqual([]);
});

test('Cyberpunk names and card texts follow the synthetic fixture boundary', () => {
  const path = 'modules/games/cyberpunk/fixtures/test.json';
  expect(forbiddenFixtureSource(JSON.stringify({ name: 'Real Name', subname: 'Real Subtitle', printed_rules_text: 'Rules' }), path)).toHaveLength(3);
  expect(forbiddenFixtureSource(JSON.stringify({ name: 'Synthetic Name', subname: 'Synthetic Subtitle' }), path)).toEqual([]);
});

test('image URLs inside multiline text fixtures are detected', () => {
  expect(forbiddenFixtureSource('before\nhttps://example.test/a.png\nafter', 'fixture.txt')).toHaveLength(1);
});
test('Yugioh fixtures reject names, descriptions and nested vendor prices',()=>{
 const path='modules/games/yugioh/fixtures/test.json';
 expect(forbiddenFixtureSource(JSON.stringify({name:'Real',desc:'text',card_prices:[],set_price:'1',cardmarket_price:'2'}),path)).toHaveLength(5);
 expect(forbiddenFixtureSource(JSON.stringify({name:'Synthetic Card',set_name:'Real'}),path)).toHaveLength(1);
});
