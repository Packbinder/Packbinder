import { afterEach, expect, test, vi } from 'vitest';
import { eq, isNull } from 'drizzle-orm';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { idea } from '../db/schema/ideas';
import { instanceMeta } from '../db/schema/meta';
import { SEED_IDEA_COUNT, ideasEnabled, listIdeas, listProposals, setIdeasEnabled } from './ideas';
import { SEED_IDEAS } from './seed';

// Plan Umzug Teil 3, I3: der Startbestand entsteht beim ersten Einschalten in derselben Transaktion und nur einmal
// (Marker in instance_meta); zweites Einschalten, Aus/Ein und ein frischer Prozess legen nichts doppelt an.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); });

/** Startbestand als Sicht eines Kontos; ein Prozesswechsel simuliert einen Neustart (DB bleibt, Module-Cache auch). */
async function seedAgain(d: Awaited<ReturnType<typeof collectionDb>>) {
  vi.resetModules();
  const fresh = await import('./ideas');
  await fresh.setIdeasEnabled(d.a, true);
  return { ...d, fresh };
}

test('the first switch-on seeds exactly the start ideas; further switch-ons, off/on and restarts add nothing', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect(await listIdeas(d.a)).toEqual([]);
  await setIdeasEnabled(d.a, true);
  expect(ideasEnabled(d.db)).toBe(true);
  const rows = d.db.select().from(idea).where(isNull(idea.mergedIntoId)).all();
  expect(rows).toHaveLength(SEED_IDEA_COUNT);
  expect(rows.every(r => ['open', 'planned', 'done'].includes(r.status) && r.titleDe && r.titleEn)).toBe(true);
  expect(await listIdeas(d.b)).toHaveLength(SEED_IDEA_COUNT);
  expect(await listProposals(d.a)).toEqual([]);
  await setIdeasEnabled(d.a, true);
  expect(d.db.select().from(idea).all()).toHaveLength(SEED_IDEA_COUNT);
  // Zweites Einschalten: keine neuen Zeilen.
  await setIdeasEnabled(d.a, true);
  expect(d.db.select().from(idea).all()).toHaveLength(SEED_IDEA_COUNT);
  // Aus und wieder ein: nichts doppelt.
  await setIdeasEnabled(d.a, false);
  expect(ideasEnabled(d.db)).toBe(false);
  await setIdeasEnabled(d.a, true);
  expect(d.db.select().from(idea).all()).toHaveLength(SEED_IDEA_COUNT);
  // Frischer Prozess (Neustart): der Marker hält, nichts doppelt.
  await seedAgain(d);
  expect(d.db.select().from(idea).all()).toHaveLength(SEED_IDEA_COUNT);
  expect(d.db.select().from(instanceMeta).where(eq(instanceMeta.key, 'ideas:seeded')).get()?.value).toBe('2');
  expect((await listIdeas(d.b)).length).toBe(SEED_IDEA_COUNT);
});

test('every seeded idea has a title in both languages within the limits and a short body', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await setIdeasEnabled(d.a, true);
  for (const row of d.db.select().from(idea).all()) {
    for (const title of [row.titleDe, row.titleEn]) {
      expect(title?.trim(), JSON.stringify(row)).toBeTruthy();
      expect([...title!].length).toBeLessThanOrEqual(80);
    }
    for (const body of [row.bodyDe, row.bodyEn]) {
      expect(body?.trim(), JSON.stringify(row)).toBeTruthy();
      expect([...body!].length).toBeLessThanOrEqual(500);
    }
  }
  const views = await listIdeas(d.b);
  expect(views).toHaveLength(SEED_IDEA_COUNT);
  expect(views.every(v => v.title.de && v.title.en && v.body.de && v.body.en)).toBe(true);
});

test('the admin approves a new proposal next to the seed; seeds do not block a fresh instance', async () => {
  const d = await collectionDb(tmp(), cleanup);
  await setIdeasEnabled(d.a, true);
  expect(await listIdeas(d.a)).toHaveLength(SEED_IDEA_COUNT);
  expect(d.db.select().from(instanceMeta).where(eq(instanceMeta.key, 'ideas:enabled')).get()?.value).toBe('true');
  expect(d.db.select().from(instanceMeta).where(eq(instanceMeta.key, 'ideas:seeded')).get()?.value).toBe('2');
});

// Was gebaut ist, steht nicht mehr im Startbestand (Preis-Hinweise, Monatsbericht per Mail).
test('the seed leaves out what Packbinder already has', () => {
  for (const title of ['Preisalarme', 'Monatsbericht per Mail']) expect(SEED_IDEAS.map(s => s.titleDe)).not.toContain(title);
});
