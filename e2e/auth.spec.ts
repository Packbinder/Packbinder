import { expect, test } from '@playwright/test';
import { ADMIN_EMAIL, consoleErrors, expectAccessible, password, signIn } from './helpers';

test('after the first account, closed registration shows a notice instead of the form', async ({ page }) => {
  await page.goto('/de/registrieren');
  await expect(page.getByRole('heading', { name: 'Registrierung geschlossen' })).toBeVisible();
  await expect(page.getByLabel('E-Mail')).toHaveCount(0);
  await page.goto('/en/register');
  await expect(page.getByRole('heading', { name: 'Registration closed' })).toBeVisible();
});

test('a wrong password shows the message for its code, no raw text', async ({ page }) => {
  await page.goto('/de/anmelden');
  await expectAccessible(page);
  await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(`${password()}x`);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('E-Mail oder Passwort stimmt nicht.');
  await expect(page.locator('body')).not.toContainText(/Invalid email|APIError|at .*\.js/);
  await expectAccessible(page);
});

test('sign in with the keyboard only: Tab and Enter', async ({ page }) => {
  await page.goto('/de/anmelden');
  const email = page.getByLabel('E-Mail');
  for (let n = 0; n < 10 && !(await email.evaluate(el => el === document.activeElement)); n++) await page.keyboard.press('Tab');
  await expect(email).toBeFocused();
  await page.keyboard.type(ADMIN_EMAIL);
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Passwort', { exact: true })).toBeFocused();
  await page.keyboard.type(password());
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/de$/);
});

test('signed in, the sign-in page leads to the overview', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/anmelden');
  await expect(page).toHaveURL(/\/de$/);
});

test('forgot password is reached from sign-in; reset without token names the code', async ({ page }) => {
  await page.goto('/de/anmelden');
  await page.getByRole('link', { name: 'Passwort vergessen?' }).click();
  await expect(page).toHaveURL(/\/de\/passwort-vergessen$/);
  await expectAccessible(page);
  await page.goto('/en/reset-password');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The link is invalid. Please request a new one.');
  await expectAccessible(page);
});

test('the sign-in page in English', async ({ page }) => {
  await page.goto('/en/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

// Ersteinrichtung (Plan Preise T3.2/T3.4): ein Nicht-Admin erreicht den Assistenten nicht (404), die englische Adresse
// heißt /en/setup; ein Aufruf nach dem Abschluss leitet zur Übersicht.
test('setup: a non-admin gets 404, /en/setup exists, a completed setup redirects', async ({ page }) => {
  await signIn(page, 'neu@example.test');
  const response = await page.goto('/de/einrichtung');
  expect(response?.status()).toBe(404);
  expect((await page.goto('/en/setup'))?.status()).toBe(404);
  await page.context().clearCookies();
  await signIn(page);
  // Nach dem Abschluss leitet der Aufruf zur Übersicht (Root wählt die Sprache des Kontos, hier de).
  await page.goto('/de/einrichtung');
  await expect(page).toHaveURL(/\/$|\/de$/);
  await page.goto('/en/setup');
  await expect(page).toHaveURL(/\/$|\/de$/);
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
});

// TCG-1: Der Geräte-Cookie kommt auch über die Server Action an und überlebt das Abmelden; die CSP-Regel stört den Ablauf nicht.
test('signing in through the form leaves a device cookie that outlives signing out, without console errors from the CSP rule', async ({ page }) => {
  const errors = consoleErrors(page);
  await signIn(page);
  const device = async () => (await page.context().cookies()).find(cookie => cookie.name.endsWith('better-auth.device'));
  const before = await device();
  expect(before).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
  const out = await page.request.post('/api/auth/sign-out', { headers: { origin: new URL(page.url()).origin }, data: {} });
  expect(out.status()).toBe(200);
  expect((await device())?.value).toBe(before!.value);
  expect(errors.filter(text => /content.security.policy/i.test(text))).toEqual([]);
});

test('signed-in return path: the sign-in page honours a safe next path', async ({ page }) => {
  await signIn(page);
  await page.goto('/en/sign-in?next=%2Fen%2Fsettings%2Faccount');
  await expect(page).toHaveURL(/\/en\/settings\/account$/);
});
