import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkGameKnowledge } from './game-agnostic-rules';
import { gameModules } from '../../src/core/modules/games';
import { sourceModules } from '../../src/core/modules/sources';
test('core contains no game, module source or module variant literals', () => {
  const files = globSync('src/**/*.ts*').filter(p => !/\.test\.tsx?$/.test(p));
  // Theme-Dichte `normal` (Plan M5 D1) ist kein Spielwissen, auch wenn eine Varianten-ID gleich heißt.
  const allowed = new Set(['src/core/themes/format.ts: normal']);
  expect(files.flatMap(p => checkGameKnowledge(readFileSync(p, 'utf8'), gameModules(), sourceModules()).map(e => `${p}: ${e}`)).filter(e => !allowed.has(e))).toEqual([]);
});
test('gate reports all module identities, rejects shared sources', () => {
  const game = { manifest: { id: 'pokemon', sources: { tcgdex: {}, cardmarket: {} }, variants: [{ id: 'reverse' }] } };
  expect(checkGameKnowledge("const a = 'pokemon'; const b = 'tcgdex'; const c = `reverse`; const d = 'cardmarket';", [game])).toEqual(['pokemon', 'tcgdex', 'reverse', 'cardmarket']);
});
test('gate also rejects registered sources that no game uses yet',()=>{
  expect(checkGameKnowledge("const source = 'future-source';",[],[{id:'future-source'}])).toEqual(['future-source']);
});
test('gate rejects image hosts of source modules, also inside URLs', () => {
  const source = { id: 'future-source', images: { hosts: ['img.example.test'] } };
  expect(checkGameKnowledge("const a = 'https://img.example.test/x'; const b = `https://img.example.test/${a}`;", [], [source])).toEqual(['img.example.test', 'img.example.test']);
});
