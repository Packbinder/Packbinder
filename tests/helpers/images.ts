import { signUpConfirmed as signUpServer } from './auth';
// Gemeinsamer Aufbau der Bild-Tests (Spec Bilder): Runtime mit Testmodulen, Bild-Testserver, zwei Konten, Karten mit Verweis.
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';
import { applyBatch, createApplyRun } from '../../src/core/catalog/apply';
import { signInServer } from '../../src/core/auth/policy';
import { catalogGame, catalogItem } from '../../src/core/db/schema/catalog';
import type { UserContext } from '../../src/core/auth/types';
import { resetImageState } from '../../src/core/images/catalog';
import { cookieHeaders, startTestRuntime, TEST_PASSWORD, validBody } from './auth';
import { card, moduleFixture, setRecord } from './catalog';
import { imageServer } from './image-server';

export type ImageAccount = { ctx: UserContext; cookie: Headers };
export function imageCard(n: number, ref: string | undefined = `c${n}`) {
  const base = card();
  return card({ number: String(n), sourceKeys: [{ source: 'demo-source', externalId: `card-${n}` }], priceKeys: [],
    ...(ref ? { imageRef: ref } : {}), origin: { ...base.origin, ...(ref ? { imageRef: 'demo-source' } : {}) } });
}
export async function imageRuntime(opts: { dir: string; cleanup: (fn: () => unknown) => void; env?: Record<string, string>; delayMs?: number; cards?: number }) {
  const server = await imageServer(opts.cleanup, { delayMs: opts.delayMs });
  vi.stubEnv('PACKBINDER_TEST_MODULES', '1'); vi.stubEnv('PACKBINDER_TEST_IMAGE_URL', server.url);
  resetImageState(); opts.cleanup(resetImageState);
  const rt = await startTestRuntime({ dir: opts.dir, env: { REGISTRATION_OPEN: 'true', ...opts.env }, cleanup: opts.cleanup });
  rt.db.update(catalogGame).set({ enabled: true }).where(eq(catalogGame.id, 'demo-game')).run();
  applyBatch(rt.db, createApplyRun(moduleFixture, { now: new Date() }), [setRecord, ...Array.from({ length: opts.cards ?? 3 }, (_, n) => imageCard(n + 1))]);
  const items = rt.db.select().from(catalogItem).all().sort((a, b) => Number(a.number) - Number(b.number));
  const accounts: ImageAccount[] = [];
  for (const name of ['a', 'b']) {
    const { user } = await signUpServer(validBody(`${name}@example.test`));
    const { headers } = await signInServer({ email: `${name}@example.test`, password: TEST_PASSWORD });
    accounts.push({ ctx: { userId: user.id, role: user.role === 'admin' ? 'admin' : 'user' }, cookie: cookieHeaders(headers) });
  }
  return { rt, server, items, admin: accounts[0], other: accounts[1] };
}
export function imageGet(path: string, cookie?: Headers, etag?: string): Request {
  const headers = new Headers(cookie); if (etag) headers.set('if-none-match', etag);
  return new Request(`http://localhost:3000${path}`, { headers });
}
