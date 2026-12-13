import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint, paired } from '../lint/text.ts';
const page = (overrides = {}) => ({file:'de/home',lang:'de',title:'Titel',description:'Beschreibung',body:'Sammlung verwalten.', ...overrides});
test('word boundaries, exclamation, lengths, language pair and sentence limits', () => {
 for (const body of ['Schnäppchen','Jetzt kaufen','jetzt verkaufen','lohnt sich','Geheimtipp','revolutionär','unschlagbar','Investment','Rendite','Text!']) assert.ok(lint(page({body})).errors.length);
 for (const body of ['deal','buy now','sell now','must-have','investment','profit']) assert.ok(lint(page({lang:'en',body})).errors.length);
 assert.equal(lint(page({lang:'en',body:'An ideal collection.'})).errors.length,0);
 assert.ok(lint(page({title:'x'.repeat(61)})).errors.length);
 assert.ok(lint(page({description:'x'.repeat(156)})).errors.length);
 assert.equal(lint(page({body:Array(31).fill('Wort').join(' ')})).warnings.length,1);
 assert.equal(lint(page({body:Array(41).fill('Wort').join(' ')})).errors.length,1);
 assert.equal(paired(['de/home']).length,1);
 assert.equal(paired(['de/home','en/home']).length,0);
 assert.equal(lint(page({body:'Investment'}),[{file:'de/home',word:'Investment',reason:'Zitat der Regel'}]).errors.length,0);
 assert.ok(lint(page({body:'Investment'}),[{file:'de/home',word:'Investment',reason:''}]).errors.length);
});
test('separate paragraphs are not one sentence',()=>{
 const body=Array(25).fill('Wort').join(' ')+'\n\n'+Array(25).fill('Wort').join(' ');
 assert.deepEqual(lint(page({body})).errors,[]);
});
test('nominative trademark punctuation is allowed without allowing emphatic punctuation',()=>{
 assert.deepEqual(lint(page({body:'Yu-Gi-Oh! und Cardfight!! Vanguard'})).errors,[]);
 assert.ok(lint(page({body:'Yu-Gi-Oh! ist toll!'})).errors.includes('exclamation'));
});
