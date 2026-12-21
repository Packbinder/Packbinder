import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';
import { captureDesignVariants } from './design-proof';

async function authenticator(page: Page, ip: string, userVerification = true) {
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': ip });
  // Exercise the explicit button deterministically; conditional availability varies by Chromium backend.
  await page.addInitScript(() => { PublicKeyCredential.isConditionalMediationAvailable = async () => false; });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: userVerification,
    isUserVerified: userVerification, automaticPresenceSimulation: true,
  } });
  return { cdp, authenticatorId };
}
async function signOut(page: Page) {
  expect((await page.request.post('/api/auth/sign-out', { headers: { origin: new URL(page.url()).origin }, data: {} })).status()).toBe(200);
}
// #113: Retry names must remain distinct if a failed attempt left its passkey in the database.
test.describe.configure({ retries: 1 });
const section = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Passkeys', exact: true }) });
for (const locale of ['de', 'en'] as const) {
  test(`passkey ${locale}: add, sign in, device cookie, remove and refuse; axe and screenshots`, async ({ page }, info) => {
    await authenticator(page, locale === 'de' ? '198.51.100.71' : '198.51.100.72');
    await signIn(page);
    const account = locale === 'de' ? '/de/einstellungen/konto' : '/en/settings/account';
    const login = locale === 'de' ? '/de/anmelden' : '/en/sign-in';
    const name = `Laptop ${locale.toUpperCase()} ${info.repeatEachIndex}-${info.retry}`;
    await page.goto(account);
    await page.getByLabel(locale === 'de' ? 'Name des Passkeys' : 'Passkey name').fill(name);
    await page.getByRole('button', { name: locale === 'de' ? 'Passkey hinzufügen' : 'Add passkey', exact: true }).click();
    await expect(section(page).getByText(name, { exact: true })).toBeVisible();
    const challenge = (await page.context().cookies()).find(c => c.name === 'better-auth.better-auth-passkey');
    expect(challenge?.httpOnly).toBe(true); expect(challenge?.sameSite).toBe('Lax');
    await expectAccessible(page);
    await section(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`passkey-account-${locale}.png`), fullPage: true });
    if (locale === 'de') await captureDesignVariants(page, 'passkey-row');
    const before = (await page.context().cookies()).find(c => c.name === 'better-auth.device');
    await signOut(page);
    await page.goto(`${login}?next=${encodeURIComponent(account)}`);
    const button = page.getByRole('button', { name: locale === 'de' ? 'Mit Passkey anmelden' : 'Sign in with a passkey', exact: true });
    await expect(button).toBeVisible();
    await expectAccessible(page);
    await page.screenshot({ path: info.outputPath(`passkey-sign-in-${locale}.png`), fullPage: true });
    await button.click();
    await expect(page).toHaveURL(new RegExp(`${account}$`));
    const after = (await page.context().cookies()).find(c => c.name === 'better-auth.device');
    expect(after?.httpOnly).toBe(true); expect(after?.sameSite).toBe('Lax');
    expect(!!after && after.value !== before?.value).toBe(true);
    const row = section(page).getByRole('listitem').filter({ hasText: name });
    await row.getByRole('button', { name: locale === 'de' ? 'Entfernen' : 'Remove', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: locale === 'de' ? 'Entfernen' : 'Remove', exact: true }).click();
    // While the dialog is open the page behind it is hidden from roles, so the row counts as gone before the server removed the passkey.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(section(page).getByText(name, { exact: true })).toHaveCount(0);
    await signOut(page); await page.goto(login);
    // Match the verification request, not the earlier options Action or streamed page messages.
    const [verification] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'POST'
        && !!response.request().headers()['next-action']
        && !!response.request().postData()?.includes('authenticatorData')),
      button.click(),
    ]);
    expect(verification.ok()).toBe(true);
    await expect(page.getByRole('main').getByRole('alert')).toContainText(locale === 'de' ? 'Passkey konnte nicht geprüft werden' : 'passkey could not be verified', { timeout: 15_000 });
  });
}

test('a forged standalone UV field cannot bypass registration verification; assertions without UV fail too', async ({ page }, info) => {
  const name = `UV test ${info.repeatEachIndex}-${info.retry}`;
  const { cdp, authenticatorId } = await authenticator(page, '198.51.100.73', false);
  await signIn(page); await page.goto('/de/einstellungen/konto');
  await page.evaluate(() => {
    const create = navigator.credentials.create.bind(navigator.credentials);
    navigator.credentials.create = async options => {
      navigator.credentials.create = create;
      if (options?.publicKey?.authenticatorSelection) options.publicKey.authenticatorSelection.userVerification = 'preferred';
      const credential = await create(options) as PublicKeyCredential;
      const response = credential.response as AuthenticatorAttestationResponse;
      const forged = new Uint8Array(response.getAuthenticatorData());
      const authenticatorUV = !!(forged[32] & 4); forged[32] |= 4;
      Object.defineProperty(window, '__testPasskeyUv', { value: { authenticatorUV, standaloneUV: !!(forged[32] & 4) }, configurable: true });
      Object.defineProperty(response, 'getAuthenticatorData', { value: () => forged.buffer });
      return credential;
    };
  });
  let actionRequests = 0;
  page.on('request', request => { if (request.method() === 'POST' && request.headers()['next-action']) actionRequests++; });
  await page.getByLabel('Name des Passkeys').fill(name);
  await page.getByRole('button', { name: 'Passkey hinzufügen', exact: true }).click();
  await expect(section(page).getByRole('alert')).toContainText('Passkey konnte nicht geprüft werden');
  expect(await page.evaluate(() => Reflect.get(window, '__testPasskeyUv'))).toEqual({ authenticatorUV: false, standaloneUV: true });
  expect(actionRequests).toBe(2); // Options and server verification both ran; this was not just a browser refusal.
  await expect(section(page).getByText(name, { exact: true })).toHaveCount(0);
  await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
  const verified = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
  } });
  await page.getByRole('button', { name: 'Passkey hinzufügen', exact: true }).click();
  await expect(section(page).getByText(name, { exact: true })).toBeVisible();
  await signOut(page); await page.goto('/de/anmelden');
  await cdp.send('WebAuthn.setResponseOverrideBits', { authenticatorId: verified.authenticatorId, isBadUV: true });
  await page.evaluate(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = options => { if (options?.publicKey) options.publicKey.userVerification = 'preferred'; return get(options); };
  });
  await page.getByRole('button', { name: 'Mit Passkey anmelden', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Passkey konnte nicht geprüft werden');
  await cdp.send('WebAuthn.setResponseOverrideBits', { authenticatorId: verified.authenticatorId, isBadUV: false });
  await signIn(page); await page.goto('/de/einstellungen/konto');
  await section(page).getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: 'Entfernen', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(section(page).getByText(name, { exact: true })).toHaveCount(0);
});

test('cancelling the browser dialog stays silent', async ({ page }) => {
  await authenticator(page, '198.51.100.74');
  await page.goto('/de/anmelden');
  await page.evaluate(() => { navigator.credentials.get = async () => { throw new DOMException('Cancelled', 'NotAllowedError'); }; });
  const button = page.getByRole('button', { name: 'Mit Passkey anmelden', exact: true });
  await button.click(); await expect(button).toBeEnabled();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
});

test('automatic options failures stay silent; the explicit button still reports the limit', async ({ page }, info) => {
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': '198.51.100.79' });
  await page.addInitScript(() => { PublicKeyCredential.isConditionalMediationAvailable = async () => true; });
  for (let n = 0; n < 11; n++) {
    const options = page.waitForResponse(r => r.request().method() === 'POST' && !!r.request().headers()['next-action']);
    await page.goto('/de/anmelden');
    await options;
  }
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('passkey-auto-options-silent.png'), fullPage: true });
  await page.getByRole('button', { name: 'Mit Passkey anmelden', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Zu viele');
  await page.screenshot({ path: info.outputPath('passkey-explicit-limit.png'), fullPage: true });
});
