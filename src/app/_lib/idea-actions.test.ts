import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { listIdeas, listProposals, SEED_IDEA_COUNT } from '../../core/ideas/ideas';

// Plan Umzug Teil 3, I1: Abstimmen und Vorschlagen über userAction, Verwaltung über adminAction (Negativtest in admin-actions.test.ts).
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./idea-actions');
const admin = await import('./admin-actions');
const tmp = useTmpDir();
const cleanups: (() => unknown)[] = [];
beforeEach(() => { request.headers = new Headers(); });
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); });
const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
const signIn = async (email: string) => { request.headers = cookieHeaders((await signInServer({ email, password: validBody('x@y.z').password })).headers); };

test('idea actions need a session and the switch; an admin approves, a user votes and takes the vote back', async () => {
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup: fn => cleanups.push(fn) });
  const a = await signUpServer(validBody('admin@example.test'));
  const b = await signUpServer(validBody('b@example.test'));
  const adminScope = await formScope(a.user.id); const scope = await formScope(b.user.id);
  expect(await actions.proposeIdeaAction(scope, form({ title: 'Idea', body: '' }))).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  await signIn('b@example.test');
  expect(await actions.proposeIdeaAction(scope, form({ title: 'Idea', body: '' }))).toEqual({ ok: false, code: 'IDEAS_DISABLED' });
  await signIn('admin@example.test');
  expect(await admin.setIdeasEnabledAction(adminScope, true)).toEqual({ ok: true, data: {} });
  await signIn('b@example.test');
  expect(await actions.proposeIdeaAction(scope, form({ title: 'x'.repeat(81), body: '' }))).toMatchObject({ ok: false, code: 'INVALID_TITLE', field: 'title' });
  expect(await actions.proposeIdeaAction(scope, form({ title: 'Idea', body: 'Text' }))).toMatchObject({ ok: true });
  const ctxA = { userId: a.user.id, role: 'admin' as const };
  const [proposal] = await listProposals(ctxA);
  await signIn('admin@example.test');
  const approved = await admin.approveProposalAction(adminScope, proposal.id, form({ title: 'Idea (en)', body: '' }));
  expect(approved).toMatchObject({ ok: true });
  const ideaId = approved.ok ? approved.data.ideaId : '';
  expect(await admin.setIdeaStatusAction(adminScope, ideaId, 'planned')).toEqual({ ok: true, data: {} });
  expect(await admin.setIdeaTextAction(adminScope, ideaId, 'de', form({ title: 'Idee', body: 'Text' }))).toEqual({ ok: true, data: {} });
  await signIn('b@example.test');
  expect(await actions.voteIdeaAction(scope, ideaId)).toEqual({ ok: true, data: { votes: 1, voted: true } });
  expect(await actions.unvoteIdeaAction(scope, ideaId)).toEqual({ ok: true, data: { votes: 0, voted: false } });
  expect(await actions.voteIdeaAction(scope, 42 as unknown as string)).toEqual({ ok: false, code: 'BAD_REQUEST' });
  expect(await listIdeas(ctxA)).toEqual(expect.arrayContaining([expect.objectContaining({ id: ideaId, status: 'planned', title: { de: 'Idee', en: 'Idea (en)' }, votes: 0 })]));
  expect(await listIdeas(ctxA)).toHaveLength(SEED_IDEA_COUNT + 1);
});
