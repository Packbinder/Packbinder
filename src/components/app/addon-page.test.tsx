import { resolve } from 'node:path';
import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test } from 'vitest';
import de from '../../../messages/de.json';
import { collectionDb } from '../../../tests/helpers/collection';
// Umbenannt: in .tsx hält die Hook-Regel useX-Aufrufe sonst für React-Hooks.
import { useCleanup as cleanupScope, useTmpDir as tmpDirs } from '../../../tests/helpers/tmp';
import { testAddon } from '../../../tests/fixtures/addons/test-addon';
import { initializeAddons, registerAddonForTests, runAddonPage, setAddonEnabled } from '@/core/addons/host';
import { addEntry } from '@/core/collection/commands';
import type { AddonApi } from '@/core/addons/public';
import { AddonPageView } from './addon-page';

// Plan M5 C3: Das Test-Addon ist nicht im Image (Spec §4.2); der Renderer wird hier mit registerAddonForTests geprüft.
const tmp = tmpDirs(); const cleanup = cleanupScope();
let data: Awaited<ReturnType<typeof collectionDb>>;
beforeEach(async () => {
  data = await collectionDb(tmp(), cleanup);
  registerAddonForTests(testAddon, resolve('tests/fixtures/addons/test-addon/drizzle'));
  await initializeAddons(data.db);
  await setAddonEnabled(data.a, 'test', true);
});
const html = (node: React.ReactNode) => renderToStaticMarkup(<NextIntlClientProvider locale="de" messages={de} timeZone="UTC">{node}</NextIntlClientProvider>);

test('the core renders the view model of a test addon: title, text with line breaks, table and stats, all as text', async () => {
  await addEntry(data.a, { ...data.input, note: '<img src=x onerror=alert(1)>' });
  let api: AddonApi | undefined;
  registerAddonForTests({ ...testAddon, pages: { '/test': async a => {
    api = a; const entries = await a.listEntries!();
    return { title: '<script>Titel</script>', blocks: [
      { type: 'text', text: 'Zeile 1\nZeile 2 <b>fett</b>' },
      { type: 'table', columns: ['Notiz', 'Menge'], rows: entries.map(e => [e.note, e.quantity]) },
      { type: 'stats', items: [{ label: 'Posten', value: entries.length }, { label: 'Status', value: '<i>ok</i>' }] },
    ] };
  } } }, resolve('tests/fixtures/addons/test-addon/drizzle'));
  const page = await runAddonPage(data.a, 'test', '/test');
  // Nach dem Handler ist die API gesperrt (M4d).
  await expect(Promise.resolve().then(() => api!.listEntries!())).rejects.toMatchObject({ body: { code: 'NOT_ELIGIBLE' } });
  const out = html(<AddonPageView page={page} />);
  expect(out).toContain('&lt;script&gt;Titel&lt;/script&gt;');
  expect(out).toContain('Zeile 1\nZeile 2 &lt;b&gt;fett&lt;/b&gt;');
  expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(out).toContain('&lt;i&gt;ok&lt;/i&gt;');
  expect(out).not.toMatch(/<script|<b>|<img|<i>/);
  expect(out).toMatch(/<h2[^>]*>/);
  expect(out).toMatch(/<table[\s\S]*Notiz[\s\S]*Menge[\s\S]*<\/table>/);
  expect(out).toMatch(/<dl[\s\S]*Posten[\s\S]*1[\s\S]*<\/dl>/);
});
