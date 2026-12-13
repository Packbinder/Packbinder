import { expect, test } from '@playwright/test';
import { expectAccessible, password, signIn } from './helpers';

test('registration waits for the fake email; confirmation is single-use, then sign-in works', async ({ page, browser, request }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung');
  const toggle = page.getByRole('switch', { name: 'Registrierung offen' });
  await toggle.check();
  const context = await browser.newContext(); const guest = await context.newPage();
  const email = `registration-${Date.now()}@example.test`;
  try {
    await guest.goto('/de/registrieren');
    await guest.getByLabel('Name').fill('Testkonto'); await guest.getByLabel('E-Mail').fill(email);
    await guest.getByLabel('Passwort', { exact: true }).fill(password());
    await guest.getByRole('combobox', { name: 'Land' }).selectOption('DE');
    await guest.getByRole('button', { name: 'Konto anlegen' }).click();
    await expect(guest.getByRole('heading', { name: 'Bestätige deine Adresse' })).toBeVisible();
    await expectAccessible(guest);
    await guest.goto('/de/anmelden');
    await guest.getByLabel('E-Mail').fill(email); await guest.getByLabel('Passwort', { exact: true }).fill(password());
    await guest.getByRole('button', { name: 'Anmelden', exact: true }).click();
    await expect(guest.getByRole('main').locator('form').getByRole('alert')).toContainText('Bitte bestätige zuerst deine Adresse');
    let url = '';
    await expect(async () => {
      const mails = await (await request.get('http://127.0.0.1:3219/mail')).json() as { to: string[]; text: string }[];
      url = mails.find(m => m.to.includes(email))?.text.match(/https?:\/\/\S+/)?.[0] ?? '';
      expect(url).toContain('/de/bestaetigen?token=');
    }).toPass();
    await guest.goto(url); await expect(guest.getByRole('heading', { name: 'Adresse bestätigt' })).toBeVisible();
    await expectAccessible(guest);
    await guest.reload(); await expect(guest.getByRole('heading', { name: 'Link ungültig oder abgelaufen' })).toBeVisible();
    await signIn(guest, email);
  } finally { await context.close(); await toggle.uncheck(); }
});
