import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

// Einstellungen als Tabs mit eigener Adresse (Entscheid Oliver 23.10.2026). Läuft vor settings.spec.ts (alphabetisch).
const TABS = [
  ['Konto', 'Account', '/de/einstellungen/konto', '/en/settings/account'],
  ['Aussehen', 'Appearance', '/de/einstellungen/aussehen', '/en/settings/appearance'],
  ['Daten', 'Data', '/de/einstellungen/daten', '/en/settings/data'],
  ['Addons', 'Add-ons', '/de/einstellungen/addons', '/en/settings/addons'],
  ['Verwaltung', 'Administration', '/de/einstellungen/verwaltung', '/en/settings/admin'],
] as const;
const bar = (page: import('@playwright/test').Page, de = true) => page.getByRole('navigation', { name: de ? 'Bereiche der Einstellungen' : 'Settings sections' });

test('/settings leads to the account tab, in German and English', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen');
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  await page.goto('/en/settings');
  await expect(page).toHaveURL(/\/en\/settings\/account$/);
});

// Je Tab ein Ablauf (axe viermal je Seite); in einer Schleife über alle Tabs sprengte der Test auf dem CI-Runner 30 Sekunden.
for (const [de, en, dePath, enPath] of TABS) {
  test(`tab ${de}: German and English address, passes axe at 360 px`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page);
    await page.goto(dePath);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einstellungen');
    const tab = bar(page).getByRole('link', { name: de });
    await expect(tab).toHaveAttribute('aria-current', 'page');
    // Am Handy ist die Leiste wischbar; der aktive Tab steht im Bild.
    const box = await tab.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    await expectAccessible(page);
    await page.goto(enPath);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
    await expect(bar(page, false).getByRole('link', { name: en })).toHaveAttribute('aria-current', 'page');
  });
}

test('tabs work with the keyboard, show the focus, and the back button returns to the previous tab', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await page.goto('/de/einstellungen/konto');
  const appearance = bar(page).getByRole('link', { name: 'Aussehen' });
  for (let i = 0; i < 30 && !(await appearance.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(appearance).toBeFocused();
  expect(await appearance.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).boxShadow !== 'none')).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/de\/einstellungen\/aussehen$/);
  await expect(appearance).toHaveAttribute('aria-current', 'page');
  await bar(page).getByRole('link', { name: 'Daten' }).click();
  await expect(page).toHaveURL(/\/de\/einstellungen\/daten$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/de\/einstellungen\/aussehen$/);
  await expect(appearance).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL(/\/de\/einstellungen\/konto$/);
  await expect(bar(page).getByRole('link', { name: 'Konto' })).toHaveAttribute('aria-current', 'page');
});

test('an account that is not admin sees four tabs and no administration', async ({ page }) => {
  await signIn(page, 'zweit@example.test');
  await page.goto('/en/settings/account');
  await expect(bar(page, false).getByRole('link')).toHaveText(['Account', 'Appearance', 'Data', 'Add-ons']);
  expect((await page.goto('/en/settings/admin'))?.status()).toBe(404);
});

test('old addresses redirect permanently: add-ons, the review under add, add itself, the pages of the old administration', async ({ page }) => {
  await signIn(page);
  for (const [from, to] of [
    ['/de/addons', '/de/einstellungen/addons'], ['/en/addons', '/en/settings/addons'],
    ['/de/eintragen/pruefen', '/de/pruefen'], ['/en/add/review', '/en/review'],
    ['/de/eintragen', '/de/hinzufuegen'], ['/de/eintragen/produkt?game=demo-game', '/de/hinzufuegen/produkt?game=demo-game'],
    ['/de/einstellungen/verwaltung?open=2', '/de/einstellungen/verwaltung/prueflisten?open=2'],
    ['/en/settings/admin?confirmed=1', '/en/settings/admin/review?confirmed=1'],
  ] as const) {
    const response = await page.request.get(from, { maxRedirects: 0 });
    expect(response.status(), from).toBe(308);
    expect(response.headers().location, from).toBe(to);
  }
});
