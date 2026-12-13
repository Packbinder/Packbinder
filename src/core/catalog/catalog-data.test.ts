import * as sources from '../modules/sources';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, test, vi, afterEach } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { checkCatalogData, readCatalogData, writeCatalogData } from './catalog-data';
import { SET_ID, CARD_ID } from '../../../tests/helpers/catalog-package';
const tmp = useTmpDir(); afterEach(() => vi.restoreAllMocks());
async function base() {
  const dir = tmp(); execFileSync('git', ['init', '-q', dir]);
  await mkdir(join(dir, 'registry')); await writeFile(join(dir, 'registry/demo-game.jsonl'), JSON.stringify({ id: SET_ID, game: 'demo-game', kind: 'set', createdAt: '2026-10-20T00:00:00.000Z' }) + '\n');
  execFileSync('git', ['-C', dir, 'add', '.']); execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'baseline']);
  return dir;
}
test('append-only registry and revocations, sorted files, mappings and blocked pairs are checked against base', async () => {
  const dir = await base(); const data = await readCatalogData(dir);
  data.registry.push({ id: CARD_ID, game: 'demo-game', kind: 'card', createdAt: '2026-10-20T00:00:00.000Z' });
  data.mappings.push({ game: 'demo-game', id: CARD_ID, keyspace: 'item', source: 'demo-source', externalId: 'a', status: 'active', since: '20261020.1' });
  await writeCatalogData(dir, data); await expect(checkCatalogData(dir, 'HEAD')).resolves.toBeUndefined();
  data.registry[0].createdAt = 'changed'; await writeCatalogData(dir, data); await expect(checkCatalogData(dir, 'HEAD')).rejects.toThrow(/append/i);
});
test.each(['missingId', 'wrongKind', 'duplicateId', 'duplicateKey', 'revoked', 'blocked', 'sourceRights', 'unsorted'])('register rejects %s', async error => {
  const dir = await base(); const d = await readCatalogData(dir);
  d.mappings.push({ game: 'demo-game', id: SET_ID, keyspace: 'set', source: 'demo-source', externalId: 'a', status: 'active', since: '20261020.1' });
  if (error === 'missingId') d.mappings[0].id = CARD_ID;
  if (error === 'wrongKind') d.mappings[0].keyspace = 'item';
  if (error === 'duplicateId') d.registry.push({ ...d.registry[0] });
  if (error === 'duplicateKey') d.mappings.push({ ...d.mappings[0] });
  if (error === 'revoked') d.revocations.push({ game: 'demo-game', keyspace: 'set', source: 'demo-source', externalId: 'a', wrongId: SET_ID, reason: 'test', since: '20261020.1' });
  if (error === 'blocked') d.blocked.push({ game: 'demo-game', keyspace: 'set', source: 'demo-source', externalId: 'a', reason: 'test', since: '20261020.1' });
  if (error === 'sourceRights') d.mappings[0].source = 'not-licensed';
  await writeCatalogData(dir, d);
  if (error === 'unsorted') await writeFile(join(dir, 'registry/demo-game.jsonl'), [CARD_ID, SET_ID].map(id => JSON.stringify({ id, game: 'demo-game', kind: 'set', createdAt: 'now' })).join('\n') + '\n');
  await expect(checkCatalogData(dir, 'HEAD')).rejects.toThrow();
});
test('ID change requires revocation; active to former and removal are permitted', async () => {
  const dir = await base(); let d = await readCatalogData(dir);
  d.registry.push({ id: CARD_ID, game: 'demo-game', kind: 'set', createdAt: 'now' });
  d.mappings.push({ game: 'demo-game', id: SET_ID, keyspace: 'set', source: 'demo-source', externalId: 'a', status: 'active', since: '20261020.1' });
  await writeCatalogData(dir, d); execFileSync('git', ['-C', dir, 'add', '.']); execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'mapping']);
  d.mappings[0].id = CARD_ID; await writeCatalogData(dir, d); await expect(checkCatalogData(dir, 'HEAD')).rejects.toThrow(/Widerruf/);
  d.revocations.push({ game: 'demo-game', keyspace: 'set', source: 'demo-source', externalId: 'a', wrongId: SET_ID, reason: 'corrected', since: '20261020.2' });
  await writeCatalogData(dir, d); await checkCatalogData(dir, 'HEAD');
  d = await readCatalogData(dir); d.mappings[0].id = SET_ID; d.mappings[0].status = 'former'; d.revocations = [];
  await writeCatalogData(dir, d); await checkCatalogData(dir, 'HEAD');
  d.mappings = []; await writeCatalogData(dir, d); await checkCatalogData(dir, 'HEAD');
});

test('revocations and blocked history cannot disappear except on rights withdrawal, forbidden keys cannot remain', async () => {
  const dir = await base(); const d = await readCatalogData(dir);
  d.revocations.push({ game: 'demo-game', keyspace: 'set', source: 'demo-source', externalId: 'wrong', wrongId: SET_ID, reason: 'test', since: '20261020.1' });
  d.blocked.push({ game: 'demo-game', keyspace: 'set', source: 'demo-source', externalId: 'blocked', reason: 'test', since: '20261020.1' });
  await writeCatalogData(dir, d); execFileSync('git', ['-C', dir, 'add', '.']); execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'history']);
  d.revocations = []; d.blocked = []; await writeCatalogData(dir, d); await expect(checkCatalogData(dir, 'HEAD')).rejects.toThrow(/Append/);
  const originalSources = sources.sourceModules(); vi.spyOn(sources, 'sourceModules').mockReturnValue(originalSources.map(s => s.id === 'demo-source' ? { ...s, packageFields: [] } : s));
  await checkCatalogData(dir, 'HEAD');
  d.mappings.push({ game: 'demo-game', id: SET_ID, keyspace: 'set', source: 'demo-source', externalId: 'not-allowed', status: 'active', since: '20261020.1' });
  await writeCatalogData(dir, d); await expect(checkCatalogData(dir, 'HEAD')).rejects.toThrow(/keys/);
});
