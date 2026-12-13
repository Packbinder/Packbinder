import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { startTestRuntime, validBody, ctxOf } from '../../../tests/helpers/auth';
import { catalogCandidate, catalogItem, catalogSourceKey, catalogPriceKey } from '../db/schema/catalog';
import { openDatabase, closeDatabase } from '../db/client';
import { stopRuntime } from '../runtime';

import { eq, getTableColumns } from 'drizzle-orm';
import { approveCandidate } from './admin';
import { upgradeCandidateRecords } from './candidate-upgrade';
const tmp=useTmpDir(); const cleanup=useCleanup();
test('startup upgrades M3a item origins without changing content or keys and a second startup changes nothing',async()=>{
  vi.stubEnv('PACKBINDER_TEST_MODULES','1'); cleanup(()=>vi.unstubAllEnvs());
  const dir=tmp(); copyFileSync('tests/fixtures/db/after-0003.sqlite',join(dir,'packbinder.sqlite'));
  const legacy=await openDatabase(dir);
  const oldOrigin={nameEn:'demo-source',sourceKeys:'demo-source',setKey:'demo-source',priceKeys:'cardmarket'};
  legacy.update(catalogItem).set({fieldOrigin:oldOrigin}).run();
  // Die M3a-Datei kennt den Bildverweis (Bilder B1) noch nicht.
  const columns = Object.fromEntries(Object.entries(getTableColumns(catalogItem)).filter(([key]) => key !== 'imageRef')) as Omit<ReturnType<typeof getTableColumns<typeof catalogItem>>, 'imageRef'>;
  const card=legacy.select(columns).from(catalogItem).get()!;
  const names=(legacy.$client.pragma('table_info(catalog_item)') as {name:string}[]).map(c=>c.name);
  const sealed:Record<string,string>={id:"'legacy-sealed'",kind:"'sealed'",number:'NULL',number_key:'NULL',category:"'box_collection'",variants:'NULL',field_origin:'?'};
  legacy.$client.prepare(`INSERT INTO catalog_item (${names.join(',')}) SELECT ${names.map(n=>sealed[n]??n).join(',')} FROM catalog_item WHERE id=?`).run(JSON.stringify({nameEn:'cardmarket',category:'cardmarket',sourceKeys:'cardmarket'}),card.id);
  const before=legacy.select(columns).from(catalogItem).all();
  const keys=legacy.select().from(catalogSourceKey).all(); const prices=legacy.select().from(catalogPriceKey).all();
  await closeDatabase(legacy);
  let rt=await startTestRuntime({dir,cleanup,env:{CATALOG_UPDATE:'false'}});
  const expected=before.map(row=>({...row,imageRef:null,fieldOrigin:{nameEn:row.fieldOrigin.nameEn,keys:row.fieldOrigin.sourceKeys,setKey:'packbinder',category:'packbinder',priceKeys:'packbinder'}}));
  expect(rt.db.select().from(catalogItem).all()).toEqual(expected);
  expect(rt.db.select().from(catalogSourceKey).all()).toEqual(keys); expect(rt.db.select().from(catalogPriceKey).all()).toEqual(prices);
  await stopRuntime(); rt=await startTestRuntime({dir,cleanup,env:{CATALOG_UPDATE:'false'}});
  expect(rt.db.select().from(catalogItem).all()).toEqual(expected);
});
test('M3a open card and sealed candidates upgrade on startup and remain approvable, upgrade is idempotent',async()=>{
  vi.stubEnv('PACKBINDER_TEST_MODULES','1'); cleanup(()=>vi.unstubAllEnvs());
  const dir=tmp(); copyFileSync('tests/fixtures/db/after-0003.sqlite',join(dir,'packbinder.sqlite'));
  const rt=await startTestRuntime({dir,cleanup,env:{CATALOG_UPDATE:'false'}});
  const account=await signUpServer(validBody('upgrade@example.test')); const admin=ctxOf(account.user);
  expect(upgradeCandidateRecords(rt.db)).toEqual({upgraded:0,rejected:0});
  await expect(approveCandidate(admin,'open-card')).resolves.toHaveProperty('itemId');
  await expect(approveCandidate(admin,'open-sealed')).resolves.toHaveProperty('itemId');
  rt.db.insert(catalogCandidate).values({id:'unknown',gameId:'demo-game',kind:'card',record:{broken:true},recordHash:'broken',reason:'fixture',createdAt:'now'}).run();
  expect(upgradeCandidateRecords(rt.db)).toEqual({upgraded:0,rejected:1});
  expect(rt.db.select().from(catalogCandidate).where(eq(catalogCandidate.id,'unknown')).get()).toMatchObject({status:'rejected',reason:expect.stringContaining('Format M3a')});
});
