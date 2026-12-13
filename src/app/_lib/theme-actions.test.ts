import { signUpConfirmed as signUpServer } from '../../../tests/helpers/auth';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import calm from '../../../modules/themes/calm/theme.json';
import { cookieHeaders, startTestRuntime, validBody } from '../../../tests/helpers/auth';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { formScope } from '../../core/auth/form-scope';
import { signInServer } from '../../core/auth/policy';
import { appearance, uploadTheme } from '../../core/themes/themes';

// Plan M5d: Aussehen über userAction; ein Konto ändert nie Themes eines anderen.
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
const actions = await import('./theme-actions');
const tmp = useTmpDir();
const cleanups: (() => unknown)[] = [];
beforeEach(() => { request.headers = new Headers(); });
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn(); });

test('appearance actions need a session, stay in the own account and report contrast warnings', async () => {
  await startTestRuntime({ dir: tmp(), env: { REGISTRATION_OPEN: 'true' }, cleanup: fn => cleanups.push(fn) });
  const a = await signUpServer(validBody('a@example.test'));
  const b = await signUpServer(validBody('b@example.test'));
  const ctxB = { userId: b.user.id, role: 'user' as const };
  const foreign = await uploadTheme(ctxB, new TextEncoder().encode(JSON.stringify({ ...calm, id: 'b-theme' })));
  const scope = await formScope(a.user.id);
  expect(await actions.setAppearanceAction(scope, null, 'dark')).toEqual({ ok: false, code: 'UNAUTHORIZED' });
  request.headers = cookieHeaders((await signInServer({ email: 'a@example.test', password: validBody('x@y.z').password })).headers);
  expect(await actions.setAppearanceAction(scope, foreign.id, 'dark')).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  expect(await actions.deleteThemeAction(scope, foreign.id)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  expect(await actions.setAppearanceAction(scope, 'album', 'dark')).toEqual({ ok: true, data: {} });
  expect(appearance({ userId: a.user.id, role: 'user' })).toMatchObject({ themeId: 'album', mode: 'dark' });
  expect(await actions.saveCustomColorsAction(scope, { base: 'calm', colors: { light: { background: 'url(x)' } } })).toMatchObject({ ok: false, code: 'THEME_INVALID' });
  const saved = await actions.saveCustomColorsAction(scope, { base: 'calm', colors: { light: { foreground: calm.modes.light.background } } });
  expect(saved.ok && saved.data.warnings.length).toBeGreaterThan(0);
  expect(appearance(ctxB)).toMatchObject({ themeId: 'calm', mode: 'system' });
  expect(await actions.setAppearanceAction(scope, null, 'sepia' as never)).toMatchObject({ ok: false, code: 'THEME_INVALID' });
});
