import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { testAddon } from '../../../tests/fixtures/addons/test-addon';
import { createAddonApi } from '../../../tests/helpers/addons';
import { startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';

import { addEntry } from '../collection/commands';
import { createOwnProduct } from '../collection/products';
import { catalogGame, catalogItem } from '../db/schema/catalog';
import { collectionEntry } from '../db/schema/collection';
import { applyBatch, createApplyRun } from '../catalog/apply';
import { card, moduleFixture, setRecord } from '../../../tests/helpers/catalog';
import { registerAddonForTests, setAddonEnabled } from './host';
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => vi.unstubAllEnvs());

// Spec Bestellt §2 „Addon-Vertrag“: keine neue Fläche. Ein Addon legt nur aktive Posten an, auch wenn es `ordered` mitgibt; `merge` gilt weiter.
test('the addon binding does not take the ordered option', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle'));
  const rt = await startTestRuntime({ dir: tmp(), env: { CATALOG_UPDATE: 'false', CATALOG_PACKAGE: 'off' }, cleanup });
  await rt.scheduler.idle();
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  const { user } = await signUpServer(validBody('addon-entry@example.test')); const ctx = { userId: user.id, role: 'admin' as const };
  await setAddonEnabled(ctx, 'test', true);
  const own = await createOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name: 'Synthetic Box', category: 'booster', languages: ['en'] });
  const input = { ownProductId: own.ownProduct.id, quantity: 1, language: 'en', condition: 'sealed' };
  const api = createAddonApi('test', ctx);
  const made = await api.addEntry!(input, { ordered: true } as never); if (!('entry' in made)) throw new Error('made');
  expect(made.entry.status).toBe('active');
  const merged = await api.addEntry!(input, { merge: true }); if (!('entry' in merged)) throw new Error('merged');
  expect(merged.entry).toMatchObject({ id: made.entry.id, quantity: 2 });
});

// Spec Grading §4 „Addon-Vertrag: keine neue Fläche“: Ein Addon setzt, ändert und liest das Grading nicht, auf keinem Weg.
test('the addon contract neither takes nor returns the grade', async () => {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle'));
  const rt = await startTestRuntime({ dir: tmp(), env: { CATALOG_UPDATE: 'false', CATALOG_PACKAGE: 'off' }, cleanup });
  await rt.scheduler.idle();
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date('2026-09-01T12:00:00Z') }), [setRecord, card()]);
  const itemId = rt.db.select().from(catalogItem).get()!.id;
  const { user } = await signUpServer(validBody('addon-grade@example.test')); const ctx = { userId: user.id, role: 'admin' as const };
  await setAddonEnabled(ctx, 'test', true);
  const input = { itemId, quantity: 1, language: 'en', variant: 'plain', condition: 'NM' };
  const grade = { gradeCompany: 'PSA', gradeLabel: '10', gradeCert: 'c-1' };
  const graded = await addEntry(ctx, { ...input, ...grade }); if (!('entry' in graded)) throw new Error('graded');
  const stored = () => rt.db.select().from(collectionEntry).where(eq(collectionEntry.id, graded.entry.id)).get()!;
  const hasGrade = (value: object) => Object.keys(value).some(key => key.startsWith('grade'));
  const api = createAddonApi('test', ctx);

  // Lesen: keine Felder in der Liste.
  const listed = await api.listEntries!();
  expect(listed.map(e => e.id)).toEqual([graded.entry.id]);
  expect(listed.some(hasGrade)).toBe(false);
  // Anlegen: mitgegebene Felder fallen weg, die Karte ist roh und ein eigener Stapel; auch das Ergebnis trägt keine Felder.
  const made = await api.addEntry!({ ...input, ...grade } as never); if (!('entry' in made)) throw new Error('made');
  expect(made.entry.id).not.toBe(graded.entry.id);
  expect(hasGrade(made.entry)).toBe(false);
  expect(rt.db.select().from(collectionEntry).where(eq(collectionEntry.id, made.entry.id)).get()).toMatchObject({ gradeCompany: null, gradeLabel: null, gradeCert: null });
  // Dublette: auch der gefundene Posten trägt keine Felder.
  const duplicate = await api.addEntry!(input); if (!('duplicateOf' in duplicate)) throw new Error('duplicate');
  expect(hasGrade(duplicate.duplicateOf)).toBe(false);
  // Ändern: Felder im Patch wirken nicht, das Grading bleibt, und das Ergebnis trägt keine Felder.
  const updated = await api.updateEntry!(graded.entry.id, { note: 'Addon', gradeCompany: 'BGS', gradeLabel: '9', gradeCert: null } as never);
  expect(hasGrade(updated)).toBe(false);
  expect(stored()).toMatchObject({ note: 'Addon', ...grade });
});
