import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkHardcodedText, flatten, icuArguments } from './i18n-rules';
import de from '../../messages/de.json';
import en from '../../messages/en.json';

test('no hard-coded text in the ui', () => {
  const files = globSync('src/{app,components}/**/*.tsx').filter(p => !/\.test\.tsx$/.test(p));
  expect(files.length).toBeGreaterThan(0);
  expect(files.flatMap(p => checkHardcodedText(readFileSync(p, 'utf8'), p).map(e => `${p}: ${e}`))).toEqual([]);
});
test('every key exists in German and English, non-empty, with the same arguments', () => {
  const [d, e] = [flatten(de), flatten(en)];
  expect(Object.keys(d).sort()).toEqual(Object.keys(e).sort());
  for (const [key, text] of Object.entries(d)) {
    expect.soft(text.trim(), `de ${key}`).not.toBe('');
    expect.soft(e[key].trim(), `en ${key}`).not.toBe('');
    expect.soft(icuArguments(text), key).toEqual(icuArguments(e[key]));
  }
});
test.each([
  ['text node', '<p>Hallo</p>', ['Hallo']],
  ['string child', "<p>{'Hallo'}</p>", ['Hallo']],
  ['template child', '<p>{`Wert ${x}`}</p>', ['Wert ']],
  ['aria-label', '<button aria-label="Schließen" />', ['aria-label=Schließen']],
  ['title expression', "<abbr title={'Near Mint'} />", ['title=Near Mint']],
  ['placeholder', '<input placeholder="Suche" />', ['placeholder=Suche']],
  ['alt', '<img alt="Karte" />', ['alt=Karte']],
  ['conditional', "<p>{ok ? 'Ja' : t('no')}</p>", ['Ja']],
  ['body', '<DialogForm body="Fester Text" />', ['body=Fester Text']],
  ['submit', '<DialogForm submit="Speichern" />', ['submit=Speichern']],
  ['summary', '<Disclosure summary="Verlauf" />', ['summary=Verlauf']],
  ['detail', '<RowHead detail="Angabe" />', ['detail=Angabe']],
  ['meta', '<HitChoice meta="Angabe" />', ['meta=Angabe']],
  ['caption', '<TableCard caption="Liste" />', ['caption=Liste']],
  ['description', '<PageHeader description="Fester Text" />', ['description=Fester Text']],
  ['hint', '<Field hint="Fester Text" />', ['hint=Fester Text']],
  ['lead', '<SubPage lead="Fester Text" />', ['lead=Fester Text']],
  ['label in an options list', `<SelectField options={[{ value: 'a', label: 'Fester Text' }]} />`, ['label:Fester Text']],
  ['label in a constant', `const options = [{ value: 'a', label: 'Fest' }];`, ['label:Fest']],
])('gate rejects %s', (_l, code, found) => {
  expect(checkHardcodedText(code)).toEqual(found);
});
test.each([
  "<p>{t('value.total')}</p>",
  '<p>{format.number(1)} · {value} €</p>',
  "<button aria-label={t('common.close')} className=\"size-4\" />",
  '<td>{row.name}</td>',
  "<div data-slot=\"card\" role=\"status\" />",
  `<PageHeader description={t('lead')} />`,
  `<Field hint={t('hint')} />`,
  `<DialogForm body={t('body')} submit={t('save')} />`,
  `<Disclosure summary={t('history')} />`,
  `<TableCard caption={t('caption', { name })} />`,
  `<SelectField options={[{ value: 'a', label: t('a') }, { value: 'b', label: names.b }]} />`,
  // Nur `label` in Objekten, andere Schlüssel und Zahlen bleiben frei.
  `const a = { value: 'Text', id: 'Text' };`,
  `const a = { label: '12 / 34' };`,
])('gate allows %s', code => {
  expect(checkHardcodedText(code)).toEqual([]);
});
test('icu arguments ignore plural branches', () => {
  expect(icuArguments('{count, plural, one {# Stück} other {# Stücke}} von {total}')).toEqual(['count', 'total']);
});
test.each([
  ['and', "<p>{error && 'Fehler'}</p>", ['Fehler']],
  ['or', "<p>{name || 'Unbekannt'}</p>", ['Unbekannt']],
  ['nullish', "<p>{name ?? 'Unbekannt'}</p>", ['Unbekannt']],
  ['attribute nullish', "<input placeholder={hint ?? 'Suche'} />", ['placeholder=Suche']],
])('gate rejects logical %s', (_l, code, found) => {
  expect(checkHardcodedText(code)).toEqual(found);
});
