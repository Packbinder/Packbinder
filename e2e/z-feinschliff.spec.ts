import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers';

async function proof(page: Page, name: string) {
  if (!process.env.PROOF_DIR) return;
  await mkdir(process.env.PROOF_DIR, { recursive: true });
  await page.screenshot({ path: join(process.env.PROOF_DIR, `${name}.png`), fullPage: false, animations: 'disabled' });
}

test('topics filter, chips and admin topic changes persist', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung/ideen');
  const enabled = page.getByRole('switch', { name: 'Ideen einschalten' });
  const wasEnabled = await enabled.getAttribute('aria-checked') === 'true';
  if (!wasEnabled) await enabled.click();
  await page.goto('/de/ideen');
  await page.getByLabel('Nach Thema filtern').selectOption('ki');
  const list = page.getByRole('list', { name: 'Ideen und Wünsche' });
  await expect(list.getByText('Produkte per Freitext erfassen')).toBeVisible();
  await expect(list.getByText('Landingpage', { exact: true })).toHaveCount(0);
  await expect(list.getByText('KI', { exact: true }).first()).toBeVisible();
  await proof(page, '01-ideen-filter-chips');
  await page.goto('/de/einstellungen/verwaltung/ideen');
  const idea = page.getByRole('listitem').filter({ has: page.getByText('Landingpage', { exact: true }) });
  await idea.getByRole('checkbox', { name: 'KI', exact: true }).check();
  await expect(idea.getByRole('checkbox', { name: 'KI', exact: true })).toBeChecked();
  await expect(idea.getByRole('checkbox', { name: 'KI', exact: true })).toBeEnabled();
  await page.reload();
  await expect(idea.getByRole('checkbox', { name: 'KI', exact: true })).toBeChecked();
  await idea.getByRole('checkbox', { name: 'KI', exact: true }).uncheck();
  await expect(idea.getByRole('checkbox', { name: 'KI', exact: true })).not.toBeChecked();
  await expect(idea.getByRole('checkbox', { name: 'KI', exact: true })).toBeEnabled();
  if (!wasEnabled) await enabled.click();
});

test('account deletion is closed and theme cards have equal dimensions', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/konto');
  const disclosure = page.locator('details').filter({ has: page.locator('#confirm-delete') });
  await expect(disclosure).not.toHaveAttribute('open');
  await expect(page.locator('#confirm-delete')).not.toBeVisible();
  await disclosure.scrollIntoViewIfNeeded();
  await proof(page, '02-konto-loeschen-zu');
  await disclosure.locator('summary').click();
  await expect(page.locator('#delete-password')).toBeVisible();
  await disclosure.scrollIntoViewIfNeeded();
  await proof(page, '03-konto-loeschen-auf');
  await page.goto('/de/einstellungen/aussehen');
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const boxes = await page.locator('input[name="theme"] + span').evaluateAll(nodes => nodes.map(n => { const r = n.getBoundingClientRect(); return [r.width, r.height]; }));
    expect(boxes.length).toBeGreaterThan(1);
    for (const [w, h] of boxes) { expect(Math.abs(w - boxes[0][0])).toBeLessThan(1); expect(h).toBe(boxes[0][1]); }
    await proof(page, `04-themes-${width}`);
  }
});

test('price deletion has two confirmations and cancel resets both languages', async ({ page }) => {
  await signIn(page);
  for (const [url, next, lost, cancel] of [
    ['/de/einstellungen/verwaltung', 'Weiter zur letzten Bestätigung', 'endgültig verloren', 'Abbrechen'],
    ['/en/settings/admin', 'Continue to final confirmation', 'permanently lost', 'Cancel'],
  ]) {
    await page.goto(url);
    const remove = page.getByRole('button', { name: /Preisdaten dieses Spiels löschen|Delete price data of this game/ }).first();
    await remove.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: next })).toBeVisible();
    await proof(page, `05-preise-erste-${url.startsWith('/de') ? 'de' : 'en'}`);
    await dialog.getByRole('button', { name: next }).click();
    await expect(dialog.getByText(new RegExp(lost))).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Endgültig löschen|Delete permanently/, exact: true })).toBeDisabled();
    await proof(page, `06-preise-zweite-gesperrt-${url.startsWith('/de') ? 'de' : 'en'}`);
    await expect(dialog.getByRole('button', { name: /Endgültig löschen|Delete permanently/, exact: true })).toBeEnabled();
    await proof(page, `06-preise-zweite-${url.startsWith('/de') ? 'de' : 'en'}`);
    await dialog.getByRole('button', { name: cancel, exact: true }).click();
    await remove.click();
    await expect(dialog.getByRole('button', { name: next })).toBeVisible();
    await dialog.getByRole('button', { name: next }).click();
    await expect(dialog.getByRole('button', { name: /Endgültig löschen|Delete permanently/, exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: cancel, exact: true }).click();
  }
});

test('failed catalog job shows safe code, message and game', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung');
  const html = await (await page.request.get('/de/einstellungen/verwaltung')).text();
  const scope = html.match(/\\"scope\\":\\"([a-f0-9]{32})\\"/)?.[1];
  expect(scope).toBeTruthy();
  const response = await page.request.post('/api/admin/catalog/sync', { headers: { origin: new URL(page.url()).origin, 'x-packbinder-scope': scope! }, data: { gameId: 'vanguard' } });
  expect(response.status()).toBe(500);
  await page.goto('/de/einstellungen/verwaltung/protokoll');
  await expect(page.getByText('NOT_FOUND: Spiel nicht eingeschaltet oder unbekannt').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/Katalog-Abgleich.*Cardfight!! Vanguard/).filter({ visible: true }).first()).toBeVisible();
  await proof(page, '07-job-fehlerdetail');
});


test('a double click cannot confirm price deletion twice', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung');
  const remove = page.getByRole('button', { name: /^Preisdaten dieses Spiels löschen/ });
  await expect(remove).toHaveCount(1);
  await remove.click();
  const dialog = page.getByRole('dialog');
  const next = dialog.getByRole('button', { name: 'Weiter zur letzten Bestätigung' });
  const box = (await next.boundingBox())!;
  // Both button labels share this part of the hit area, despite the shorter second dialog.
  await next.dblclick({ position: { x: box.width - 12, y: 6 } });
  await page.waitForTimeout(1700);
  await page.reload();
  await expect(remove).toHaveCount(1);
});

test('only the second confirmation deletes local price history', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung');
  const remove = page.getByRole('button', { name: /^Preisdaten dieses Spiels löschen/ });
  await expect(remove).toHaveCount(1);
  await remove.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Weiter zur letzten Bestätigung' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Endgültig löschen', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await expect(remove).toHaveCount(0);
});
