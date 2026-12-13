import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { imagesEnabled } from '@/core/images/settings';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cookieHeaders, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { isRegistrationOpen } from '../../core/auth/policy';
import { legalTexts } from '../../core/settings';
import { themeSettings } from '../../core/themes/themes';
import { ideasEnabled } from '../../core/ideas/ideas';
import { getRuntime } from '../../core/runtime';
import * as workers from '../../core/catalog/worker-client';

// Plan M5 C2: Jede Admin-Action läuft über adminAction; ein Nutzer, der sie direkt aufruft, wird abgewiesen.
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./admin-actions');

const tmp = useTmpDir();
const cleanups: (() => unknown)[] = [];
beforeEach(() => { request.headers = new Headers(); });
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); });
const form = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
// Plausible Argumente je Action; abgewiesen werden muss trotzdem jede.
function calls(userId: string, scope: string): [string, () => Promise<unknown>][] {
  const subject = { kind: 'own_product' as const, id: 'u_x' };
  return [
    ['setGameEnabledAction', () => actions.setGameEnabledAction(scope, 'demo-game', true)],
    ['setSourceEnabledAction', () => actions.setSourceEnabledAction(scope, 'demo-source', false)],
    ['setImagesEnabledAction', () => actions.setImagesEnabledAction(scope, true)],
    ['setImageSourceEnabledAction', () => actions.setImageSourceEnabledAction(scope, 'demo-source', false)],
    ['deleteCatalogImagesAction', () => actions.deleteCatalogImagesAction(scope)],
    ['decidePhotoReplacementAction', () => actions.decidePhotoReplacementAction(scope, 'release_x', true)],
    ['removeSharedPhotoAction', () => actions.removeSharedPhotoAction(scope, 'it_x')],
    ['saveRegistrationLimitAction', () => actions.saveRegistrationLimitAction(scope, form({ limit: '200' }))],
    ['setRegistrationAction', () => actions.setRegistrationAction(scope, true)],
    ['saveConfirmationRuleAction', () => actions.saveConfirmationRuleAction(scope, form({ minAgeDays: '0', minEntries: '0' }))],
    ['saveLegalTextsAction', () => actions.saveLegalTextsAction(scope, form({ imprintDe: 'x', imprintEn: 'x', privacyDe: 'x', privacyEn: 'x' }))],
    ['sendTestMailAction', () => actions.sendTestMailAction(scope)],
    ['deleteGamePricesAction', () => actions.deleteGamePricesAction(scope, 'demo-game')],
    ['savePriceOutlierAction', () => actions.savePriceOutlierAction(scope, form({ threshold: '0,5' }))],
    ['previewPriceProfileAction', () => actions.previewPriceProfileAction(scope, 'hobby')],
    ['changePriceProfileAction', () => actions.changePriceProfileAction(scope, 'pro', false)],
    ['confirmPriceProfileAction', () => actions.confirmPriceProfileAction(scope)],
    ['retrySetupBootstrapAction', () => actions.retrySetupBootstrapAction(scope)],
    ['completeSetupAction', () => actions.completeSetupAction(scope, form({ cancel: '1' }))],
    ['setRoleAction', () => actions.setRoleAction(scope, userId, 'admin')],
    ['setPasswordAction', () => actions.setPasswordAction(scope, userId, form({ password: 'x'.repeat(16) }))],
    ['deleteAccountAction', () => actions.deleteAccountAction(scope, userId)],
    ['approveAction', () => actions.approveAction(scope, subject)],
    ['rejectAction', () => actions.rejectAction(scope, subject)],
    ['completeCandidateAction', () => actions.completeCandidateAction(scope, 'cand', form({ number: '1' }))],
    ['revokeAction', () => actions.revokeAction(scope, subject)],
    ['retireAction', () => actions.retireAction(scope, 'it_x')],
    ['rejectCorrectionAction', () => actions.rejectCorrectionAction(scope, 'proposal_x')],
    ['revertCorrectionAction', () => actions.revertCorrectionAction(scope, 'it_x', 'nameEn')],
    ['setAddonEnabledAction', () => actions.setAddonEnabledAction(scope, 'test', true)],
    ['setThemeEnabledAction', () => actions.setThemeEnabledAction(scope, 'album', false)],
    ['setDefaultThemeAction', () => actions.setDefaultThemeAction(scope, 'album')],
    ['setCustomThemesAction', () => actions.setCustomThemesAction(scope, false)],
    ['setIdeasEnabledAction', () => actions.setIdeasEnabledAction(scope, true)],
    ['approveProposalAction', () => actions.approveProposalAction(scope, 'proposal', form({ title: 'x', body: '' }))],
    ['rejectProposalAction', () => actions.rejectProposalAction(scope, 'proposal')],
    ['setIdeaTopicsAction', () => actions.setIdeaTopicsAction(scope, 'idea', ['ki'])],
    ['setIdeaStatusAction', () => actions.setIdeaStatusAction(scope, 'idea', 'planned')],
    ['setIdeaTextAction', () => actions.setIdeaTextAction(scope, 'idea', 'en', form({ title: 'x', body: '' }))],
    ['mergeIdeasAction', () => actions.mergeIdeasAction(scope, 'idea', 'other')],
  ];
}

test('every exported action is an adminAction and every one is covered here', () => {
  const src = readFileSync('src/app/_lib/admin-actions.ts', 'utf8');
  const exported = [...src.matchAll(/^export const (\w+) = (\w+)\(/gm)];
  expect(exported.length).toBeGreaterThan(0);
  expect(exported.filter(m => m[2] !== 'adminAction').map(m => m[1])).toEqual([]);
  expect(src).not.toMatch(/^export (async )?function/m);
  expect(exported.map(m => m[1]).sort()).toEqual(calls('x', 'x').map(([name]) => name).sort());
});

test('a signed-in user calling any admin action directly is FORBIDDEN and nothing changes; without session UNAUTHORIZED', async () => {
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup: fn => cleanups.push(fn) });
  await signUpServer(validBody('admin@example.test'));
  const user = await signUpServer(validBody('user@example.test'));
  // Mit der passenden Kontokennung: Abgewiesen wird wegen der Rolle, nicht wegen der Kennung.
  const scope = await formScope(user.user.id);
  for (const [name, call] of calls(user.user.id, scope)) expect([name, await call()]).toEqual([name, { ok: false, code: 'UNAUTHORIZED' }]);
  request.headers = cookieHeaders((await signInServer({ email: 'user@example.test', password: validBody('x@y.z').password })).headers);
  for (const [name, call] of calls(user.user.id, scope)) expect([name, await call()]).toEqual([name, { ok: false, code: 'FORBIDDEN' }]);
  const { db, config } = getRuntime();
  expect(db.$client.prepare('SELECT role FROM user WHERE id = ?').get(user.user.id)).toEqual({ role: 'user' });
  expect(legalTexts().imprint.de).toBe('');
  expect(await isRegistrationOpen(db, config)).toBe(true);
  expect(themeSettings(db)).toEqual({ enabled: ['calm', 'album'], defaultId: 'calm', allowCustom: true });
  expect(ideasEnabled(db)).toBe(false);
  expect(imagesEnabled(db)).toBe(false);
});

test('a demoted admin with an old session is FORBIDDEN (role read fresh)', async () => {
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup: fn => cleanups.push(fn) });
  await signUpServer(validBody('admin@example.test'));
  const second = await signUpServer(validBody('second@example.test'));
  getRuntime().db.$client.prepare("UPDATE user SET role = 'admin' WHERE id = ?").run(second.user.id);
  request.headers = cookieHeaders((await signInServer({ email: 'second@example.test', password: validBody('x@y.z').password })).headers);
  const scope = await formScope(second.user.id);
  expect(await actions.setRegistrationAction(scope, false)).toEqual({ ok: true, data: {} });
  // Ein Formular eines anderen Kontos schreibt nicht (ACCOUNT_CHANGED, #38).
  expect(await actions.setRegistrationAction(await formScope('other'), true)).toEqual({ ok: false, code: 'ACCOUNT_CHANGED' });
  getRuntime().db.$client.prepare("UPDATE user SET role = 'user' WHERE id = ?").run(second.user.id);
  expect(await actions.setRegistrationAction(scope, true)).toEqual({ ok: false, code: 'FORBIDDEN' });
});

test('an admin saves the rule and legal texts; invalid numbers are INVALID_NUMBER; the last admin stays', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup: fn => cleanups.push(fn) });
  const admin = await signUpServer(validBody('admin@example.test'));
  request.headers = cookieHeaders((await signInServer({ email: 'admin@example.test', password: validBody('x@y.z').password })).headers);
  const scope = await formScope(admin.user.id);
  expect(await actions.saveLegalTextsAction(scope, form({ imprintDe: 'Zeile 1\nZeile 2', imprintEn: 'Line', privacyDe: '', privacyEn: '' }))).toEqual({ ok: true, data: {} });
  expect(legalTexts().imprint).toEqual({ de: 'Zeile 1\nZeile 2', en: 'Line' });
  expect(await actions.saveConfirmationRuleAction(scope, form({ minAgeDays: '-1', minEntries: '2' }))).toMatchObject({ ok: false, code: 'INVALID_NUMBER' });
  expect(await actions.saveConfirmationRuleAction(scope, form({ minAgeDays: '7', minEntries: '2' }))).toEqual({ ok: true, data: {} });
  expect(rt.db.$client.prepare("SELECT value FROM instance_meta WHERE key = 'confirmMinAgeDays'").get()).toEqual({ value: '7' });
  expect(await actions.setRoleAction(scope, admin.user.id, 'user')).toEqual({ ok: false, code: 'LAST_ADMIN' });
  expect(await actions.deleteAccountAction(scope, admin.user.id)).toMatchObject({ ok: false, code: 'ADMIN_DELETE_SELF' });
  expect(await actions.setGameEnabledAction(scope, 'demo-game', 'yes' as unknown as boolean)).toEqual({ ok: false, code: 'BAD_REQUEST' });
});

// Codex-Gegenlesen PR #49 (high 1): der Assistent schickt je Spiel einen Wert `games`; alle zählen, nur registrierte Spiele.
test('setup with several games enables exactly those; unknown or non-text games are refused', async () => {
  vi.spyOn(workers, 'runPackageInWorker').mockResolvedValue({ skipped: 'no-package' } as never);
  vi.spyOn(workers, 'runSyncInWorker').mockResolvedValue({} as never);
  vi.spyOn(workers, 'runPricesInWorker').mockResolvedValue({ migration: null, games: [] });
  cleanups.push(() => vi.restoreAllMocks());
  const rt = await startTestRuntime({ dir: tmp(), cleanup: fn => cleanups.push(fn) });
  const admin = await signUpServer(validBody('admin@example.test'));
  request.headers = cookieHeaders((await signInServer({ email: 'admin@example.test', password: validBody('x@y.z').password })).headers);
  const scope = await formScope(admin.user.id);
  const setup = (games: (string | Blob)[]) => {
    const f = form({ language: 'de', country: 'DE', profile: 'hobby', registrationOpen: 'false', confirmMinAgeDays: '0', confirmMinEntries: '0' });
    for (const game of games) f.append('games', game);
    return actions.completeSetupAction(scope, f);
  };
  expect(await setup(['pokemon', 'nope'])).toMatchObject({ ok: false, code: 'UNKNOWN_GAME' });
  expect(await setup(['pokemon', new Blob(['magic'])])).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
  expect(await setup(['pokemon', 'magic'])).toMatchObject({ ok: true });
  const enabled = rt.db.$client.prepare('SELECT id FROM catalog_game WHERE enabled = 1 ORDER BY id').all();
  expect(enabled).toEqual([{ id: 'magic' }, { id: 'pokemon' }]);
});

test('an admin switches themes, the default and own themes (Plan M5d)', async () => {
  const rt = await startTestRuntime({ dir: tmp(), cleanup: fn => cleanups.push(fn) });
  const admin = await signUpServer(validBody('admin@example.test'));
  request.headers = cookieHeaders((await signInServer({ email: 'admin@example.test', password: validBody('x@y.z').password })).headers);
  const scope = await formScope(admin.user.id);
  expect(await actions.setThemeEnabledAction(scope, 'calm', false)).toEqual({ ok: false, code: 'THEME_DEFAULT_REQUIRED' });
  expect(await actions.setDefaultThemeAction(scope, 'album')).toEqual({ ok: true, data: {} });
  expect(await actions.setThemeEnabledAction(scope, 'calm', false)).toEqual({ ok: true, data: {} });
  expect(await actions.setCustomThemesAction(scope, false)).toEqual({ ok: true, data: {} });
  expect(await actions.setCustomThemesAction(scope, 'no' as unknown as boolean)).toEqual({ ok: false, code: 'BAD_REQUEST' });
  expect(themeSettings(rt.db)).toEqual({ enabled: ['album'], defaultId: 'album', allowCustom: false });
});
