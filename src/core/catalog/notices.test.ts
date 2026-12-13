import { expect, test } from 'vitest';
import { catalogDb } from '../../../tests/helpers/catalog';
import { useTmpDir, useCleanup } from '../../../tests/helpers/tmp';
import { catalogGame } from '../db/schema/catalog';
import { sourceModuleSchema } from '../modules/source-module';
import { tcgcsv } from '../../../modules/sources/tcgcsv';
import { riotgallery } from '../../../modules/sources/riotgallery';
import { punkrecords } from '../../../modules/sources/punkrecords';
import { digimoncardio } from '../../../modules/sources/digimoncardio';
import { sourceNotices } from './read';
const tmp = useTmpDir(); const cleanup = useCleanup();
const RIOT = "Packbinder was created under Riot Games' \"Legal Jibber Jabber\" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.";
test('source notice: Riot wording in both languages, untranslated; contract accepts an optional notice', () => {
  expect(riotgallery.notice).toEqual({ de: RIOT, en: RIOT });
  expect(sourceModuleSchema.safeParse({ ...riotgallery, notice: { de: '', en: 'x' } }).success).toBe(false);
});
test('a game shows the notice of every source it uses only while it is enabled, independent of images and prices', async () => {
  const db = await catalogDb(tmp(), cleanup);
  db.insert(catalogGame).values({ id: 'riftbound', kind: 'full', enabled: false, updatedAt: 'now' }).run();
  expect(sourceNotices('riftbound', db)).toEqual([]);
  db.update(catalogGame).set({ enabled: true }).run();
  expect(sourceNotices('riftbound', db)).toEqual([{ de: RIOT, en: RIOT }]);
  expect(sourceNotices('unknown', db)).toEqual([]);
});
test('One Piece shows the Bandai notice of punk-records only while it is enabled (Spec One Piece §2.4)', async () => {
  const db = await catalogDb(tmp(), cleanup);
  db.insert(catalogGame).values({ id: 'one-piece', kind: 'full', enabled: false, updatedAt: 'now' }).run();
  expect(sourceNotices('one-piece', db)).toEqual([]);
  db.update(catalogGame).set({ enabled: true }).run();
  expect(sourceNotices('one-piece', db)).toEqual([punkrecords.notice]);
  expect(punkrecords.notice?.en).toContain('Packbinder is not affiliated with or endorsed by Bandai.');
});
test('Digimon shows the notice of digimoncard.io only while it is enabled; Vanguard has none (Spec Digimon und Vanguard Abnahme 5)', async () => {
  const db = await catalogDb(tmp(), cleanup);
  db.insert(catalogGame).values([{ id: 'digimon', kind: 'full', enabled: false, updatedAt: 'now' }, { id: 'vanguard', kind: 'sealed', enabled: true, updatedAt: 'now' }]).run();
  expect(sourceNotices('digimon', db)).toEqual([]);
  db.update(catalogGame).set({ enabled: true }).run();
  expect(sourceNotices('digimon', db)).toEqual([digimoncardio.notice]);
  expect(digimoncardio.notice?.en).toContain('Packbinder is not affiliated with or endorsed by Bandai or digimoncard.io.');
  expect(sourceNotices('vanguard', db)).toEqual([]);
});

test('TCGplayer disclaimer is shown for enabled games using TCGCSV', async () => {
  const db = await catalogDb(tmp(), cleanup);
  db.insert(catalogGame).values({ id: 'pokemon', kind: 'full', enabled: true, updatedAt: 'now' }).run();
  expect(sourceNotices('pokemon', db)).toContainEqual(tcgcsv.notice);
  expect(tcgcsv.notice?.en).toContain('not endorsed or certified by TCGplayer');
});
