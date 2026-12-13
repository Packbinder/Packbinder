import { signUpConfirmed as signUpServer } from '../../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../../tests/helpers/tmp';
import { signInServer } from '../../../core/auth/policy';
import { addEntry, createFolder } from '../../../core/collection/commands';
import { createOwnProduct } from '../../../core/collection/products';
import { catalogGame } from '../../../core/db/schema/catalog';
import { parseExport } from '../../../core/exchange/format';
import { GET as exportCsv } from '../export.csv/route';
import { GET as exportJson } from './route';

const tmp = useTmpDir();
const cleanup = useCleanup();
afterEach(() => { vi.unstubAllEnvs(); });

async function setup() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  const accounts = [];
  for (const name of ['a', 'b']) {
    const { user } = await signUpServer(validBody(`${name}@example.test`));
    const { headers } = await signInServer({ email: `${name}@example.test`, password: TEST_PASSWORD });
    const ctx = { userId: user.id, role: user.role === 'admin' ? 'admin' as const : 'user' as const };
    const product = (await createOwnProduct(ctx, { gameId: 'demo-game', kind: 'sealed', name: `Product of ${name}`, category: 'booster', languages: ['en'] })).ownProduct;
    await addEntry(ctx, { ownProductId: product.id, quantity: 1, language: 'en', condition: 'sealed', note: `note of ${name}` });
    await createFolder(ctx, `Folder of ${name}`);
    accounts.push({ ctx, cookie: cookieHeaders(headers) });
  }
  return accounts;
}
const get = (path: string, cookie?: Headers) => new Request(`http://localhost:3000${path}`, { headers: cookie });

test('JSON export: only the own data, as a download', async () => {
  const [a] = await setup();
  const res = await exportJson(get('/api/export', a.cookie));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
  expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="packbinder-export-\d{4}-\d{2}-\d{2}\.json"$/);
  expect(res.headers.get('cache-control')).toBe('no-store');
  const text = await res.text();
  const doc = parseExport(JSON.parse(text));
  expect(doc.folders.map(f => f.name)).toEqual(['Folder of a']);
  expect(doc.ownProducts.map(p => p.name)).toEqual(['Product of a']);
  expect(text).not.toMatch(/of b|b@example/);
});

test('CSV export: only the own entries, as a download', async () => {
  const [, b] = await setup();
  const res = await exportCsv(get('/api/export.csv', b.cookie));
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="packbinder-collection-\d{4}-\d{2}-\d{2}\.csv"$/);
  const text = await res.text();
  expect(text).toContain('note of b');
  expect(text).not.toMatch(/of a\b/);
});

test('without a session: 401 UNAUTHORIZED, no data', async () => {
  await setup();
  for (const handler of [exportJson, exportCsv]) {
    const res = await handler(get('/api/export'));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  }
  const forged = new Headers({ cookie: 'better-auth.session_token=forged' });
  expect((await exportJson(get('/api/export', forged))).status).toBe(401);
});
