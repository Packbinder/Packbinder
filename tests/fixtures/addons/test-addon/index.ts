import { z } from 'zod';
import type { Addon, AddonApi } from '../../../../src/core/addons/public';

export const testAddon: Addon = {
  manifest: {
    id: 'test', name: { de: 'Test', en: 'Test' }, description: { de: 'Vertragsprobe', en: 'Contract probe' },
    version: '1.0.0', coreVersion: '0.1.0', permissions: ['entries', 'folders', 'catalog', 'pricePoints', 'values', 'snapshots'],
    tables: [{ name: 'addon_test_notes', userColumn: 'owner' }], settings: z.object({ greeting: z.string().default('hello') }),
    hosts: ['allowed.example.test'], pages: [{ path: '/test', name: { de: 'Test', en: 'Test' } }],
    jobs: [{ id: 'daily', scope: 'user', cron: '13 5 * * *' }, { id: 'instance', scope: 'instance', cron: '23 5 * * *' }],
  },
  jobs: {
    daily: async ({ api }) => { if (api) await api.rows('addon_test_notes').insert({ text: String((await api.listEntries!()).length) }); },
    instance: async context => { if ('api' in context) throw new Error('Instance job received user API'); },
  },
  // Ansichtsmodell (Plan M5 C3): Titel und Bausteine, kein React; der Kern prüft und rendert es.
  pages: { '/test': async api => ({ title: 'Test', blocks: [{ type: 'table', columns: ['note', 'quantity'], rows: (await api.listEntries!()).map(e => [e.note, e.quantity]) }] }) },
};

export async function copyEntry(api: AddonApi) {
  const [entry] = await api.listEntries!();
  return api.addEntry!({ ...entry, quantity: 2, note: 'addon command' }, { merge: true });
}
