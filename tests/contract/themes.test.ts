import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { contrastFailures, parseThemeFile } from '../../src/core/themes/format';
import { shippedThemes } from '../../src/core/themes/shipped';

// Spec §4.3: Ein mitgeliefertes Theme, das Schema oder Kontrast nicht besteht, kommt nicht ins Repo.
const dirs = readdirSync('modules/themes', { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
test('every theme folder is registered', () => {
  expect(shippedThemes().map(t => t.id).sort()).toEqual([...dirs].sort());
});
test.each(dirs)('theme %s passes schema and contrast in both modes', dir => {
  const r = parseThemeFile(readFileSync(`modules/themes/${dir}/theme.json`));
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.theme.id).toBe(dir);
  expect(contrastFailures(r.theme)).toEqual([]);
});
test('at least two shipped themes prove the switch', () => {
  expect(shippedThemes().length).toBeGreaterThanOrEqual(2);
});
test('no shipped theme uses the id reserved for the chosen own theme', async () => {
  const { OWN_THEME_ATTR } = await import('../../src/core/themes/themes');
  expect(shippedThemes().map(t => t.id)).not.toContain(OWN_THEME_ATTR);
  expect(dirs).not.toContain(OWN_THEME_ATTR);
});
