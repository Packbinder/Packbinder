import { signUpConfirmed as signUpServer } from '../../../../../tests/helpers/auth';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from '../../../../../tests/helpers/auth';
import { useCleanup, useTmpDir } from '../../../../../tests/helpers/tmp';
import { formScope } from '../../../../core/auth/form-scope';
import { signInServer } from '../../../../core/auth/policy';
import { catalogGame } from '../../../../core/db/schema/catalog';
import { importPending } from '../../../../core/db/schema/collection';
import { CSV_MAX_BYTES } from '../../../../core/exchange/csv-import';
import { SCOPE_HEADER } from '../../../_lib/upload';
import { GET as template } from '../template.csv/route';
import { POST } from './route';

// Spec CSV §1 und §5: Upload-Vertrag vor dem Inhalt (Sitzung, Herkunft, Kontokennung, Typ, Grenze); zwei Schritte über denselben Weg.
const tmp = useTmpDir(); const cleanup = useCleanup();
const ORIGIN = 'http://localhost:3000';
afterEach(() => { vi.unstubAllEnvs(); });

async function setup() {
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1');
  const rt = await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  const { user } = await signUpServer(validBody('csv@example.test'));
  const { headers } = await signInServer({ email: 'csv@example.test', password: TEST_PASSWORD });
  const cookie = cookieHeaders(headers); cookie.set(SCOPE_HEADER, await formScope(user.id));
  const rows = () => rt.db.select().from(importPending).where(eq(importPending.userId, user.id)).all();
  return { cookie, rows };
}
type Init = { cookie?: Headers; origin?: string; type?: string; scope?: string; query?: string };
const request = (body: BodyInit, init: Init = {}) => {
  const headers = new Headers(init.cookie);
  if (init.scope !== undefined) headers.set(SCOPE_HEADER, init.scope);
  headers.set('origin', init.origin ?? ORIGIN); headers.set('content-type', init.type ?? 'text/csv');
  return new Request(`${ORIGIN}/api/pending/import${init.query ?? '?mode=preview'}`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit);
};
const CSV = 'Name;Menge;Spiel\nErfundene Karte;2;demo-game\n';
const answer = async (res: Response) => ({ status: res.status, body: await res.json() as { ok: boolean; code?: string; data?: { status: string; counts: { new: number; alreadyImported: number } } } });

test('without a session, from a foreign origin, with a wrong account scope or type nothing is read', async () => {
  const { cookie, rows } = await setup();
  const code = async (init: Init) => { const r = await answer(await POST(request(CSV, init))); return [r.status, r.body.code]; };
  expect(await code({ query: '?mode=import' })).toEqual([401, 'UNAUTHORIZED']);
  expect(await code({ cookie, origin: 'https://evil.example', query: '?mode=import' })).toEqual([403, 'FORBIDDEN_ORIGIN']);
  expect(await code({ cookie, scope: 'other', query: '?mode=import' })).toEqual([409, 'ACCOUNT_CHANGED']);
  expect(await code({ cookie, type: 'application/json', query: '?mode=import' })).toEqual([415, 'CSV_INVALID']);
  expect(rows()).toEqual([]);
});

test('a file over the limit is refused', async () => {
  const { cookie, rows } = await setup();
  const r = await answer(await POST(request('x'.repeat(CSV_MAX_BYTES + 1), { cookie, query: '?mode=import' })));
  expect([r.status, r.body.code]).toEqual([413, 'TOO_LARGE']);
  expect(rows()).toEqual([]);
});

test('preview writes nothing, import writes, a second upload brings nothing new and "as new" takes it again', async () => {
  const { cookie, rows } = await setup();
  const first = await answer(await POST(request(CSV, { cookie })));
  expect(first.body.data).toMatchObject({ status: 'preview', counts: { new: 1 } });
  expect(rows()).toEqual([]);
  expect((await answer(await POST(request(CSV, { cookie, query: '?mode=import' })))).body.data).toMatchObject({ status: 'imported', counts: { new: 1 } });
  expect(rows()).toHaveLength(1);
  expect((await answer(await POST(request(CSV, { cookie })))).body.data).toMatchObject({ status: 'preview', counts: { new: 0, alreadyImported: 1 } });
  expect((await answer(await POST(request(CSV, { cookie, query: '?mode=import&new=1' })))).body.data).toMatchObject({ status: 'imported', counts: { new: 1, alreadyImported: 0 } });
  expect(rows()).toHaveLength(2);
});

test('the game from the form applies; an unknown mode is only a preview; file errors keep their code', async () => {
  const { cookie, rows } = await setup();
  const bare = 'Name;Menge\nErfundene Karte;2\n';
  expect((await answer(await POST(request(bare, { cookie, query: '?mode=whatever&game=demo-game' })))).body.data).toMatchObject({ status: 'preview', counts: { new: 1 } });
  expect(rows()).toEqual([]);
  await POST(request(bare, { cookie, query: '?mode=import&game=demo-game' }));
  expect(rows().map(r => r.gameId)).toEqual(['demo-game']);
  const missing = await answer(await POST(request('Spiel\ndemo-game\n', { cookie })));
  expect([missing.status, missing.body.code]).toEqual([400, 'CSV_MISSING_COLUMN']);
});

test('the sample file needs a session and previews without an error', async () => {
  const { cookie } = await setup();
  expect((await template(new Request(`${ORIGIN}/api/pending/template.csv`))).status).toBe(401);
  const res = await template(new Request(`${ORIGIN}/api/pending/template.csv`, { headers: cookie }));
  expect(res.headers.get('content-type')).toContain('text/csv');
  expect(res.headers.get('content-disposition')).toContain('packbinder-import-example');
  const preview = await answer(await POST(request(await res.text(), { cookie, query: '?mode=preview&game=demo-game' })));
  expect(preview.body.data).toMatchObject({ status: 'preview', counts: { rows: 2, new: 2, errors: 0 } });
});
