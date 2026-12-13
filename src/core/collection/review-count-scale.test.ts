import { expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { scaled } from '../../../tests/helpers/time';
import { openCorrectionCount } from '../userdata/instance/corrections';
import { openReleaseCount } from '../userdata/instance/photo-release';
const tmp = useTmpDir(); const cleanup = useCleanup();

test.each([['corrections', openCorrectionCount], ['photos', openReleaseCount]] as const)('%s menu count starts with proposals instead of walking a large catalog', async (_name, count) => {
  const d = await collectionDb(tmp(), cleanup);
  d.db.$client.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<100000)
    INSERT INTO catalog_item (id, game_id, kind, slug, name_en, name_search, field_origin, created_at, updated_at)
    SELECT 'scale-'||x, 'demo-game', 'sealed', 'scale-'||x, 'Synthetic', 'synthetic', '{}', 'now', 'now' FROM n`);

  const plans: { detail: string }[][] = [];
  const prepare = d.db.$client.prepare.bind(d.db.$client);
  const spy = vi.spyOn(d.db.$client, 'prepare').mockImplementation((sql: string) => {
    const statement = prepare(sql);
    if (sql.startsWith('select count(')) {
      const get = statement.get.bind(statement);
      vi.spyOn(statement, 'get').mockImplementation((...params: unknown[]) => {
        plans.push(prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[]);
        return get(...params);
      });
    }
    return statement;
  });
  const started = performance.now();
  expect(count(d.db, null, ['demo-game'])).toBe(0);
  spy.mockRestore();
  expect(performance.now() - started).toBeLessThan(scaled(15));
  expect(plans[0][0].detail).toMatch(/SCAN (catalog_correction_proposal|photo_release)/);
});
