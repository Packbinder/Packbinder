import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';

export const ADMIN_EMAIL = 'admin@example.test';
export const password = () => process.env.TEST_PASSWORD!;

/** axe (WCAG 2.1 AA) für die aktuelle Seite; mit beiden mitgelieferten Themes, hell und dunkel (Plan M5, Barrierefreiheit). */
export async function expectAccessible(page: Page) {
  // Legacy-axe überspringt fremde Frames. Auch verschachtelte Frames prüfen; window.origin
  // berücksichtigt die geerbte Herkunft von about:blank/srcdoc und isolierte Sandbox-Frames.
  const origin = new URL(page.url()).origin;
  for (const frame of page.frames()) {
    if (frame !== page.mainFrame() && await frame.evaluate(() => window.origin) !== origin) {
      throw new Error('axe Legacy-Modus: fremde iframes werden nicht geprüft; Standardmodus für diese Seite verwenden.');
    }
  }
  // Next.js setzt den Titel per gestreamter Metadaten erst nach dem Inhalt; ohne Warten fällt die Regel `document-title` gelegentlich (#25).
  await expect(page).toHaveTitle(/\S/);
  // Ohne Übergänge: sonst misst axe Farben mitten im Wechsel von hell nach dunkel.
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  // Die Wahl des Kontos (data-mode) weicht für die Prüfung dem emulierten Gerät, danach gilt sie wieder.
  const original = await page.evaluate(() => { const root = document.documentElement; const saved = [root.dataset.theme ?? '', root.dataset.mode ?? '']; delete root.dataset.mode; return saved; });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const theme of ['calm', 'album']) {
      await page.evaluate(id => { document.documentElement.dataset.theme = id; }, theme);
      // Legacy-Modus (#99): `axe.run` in der Seite statt `runPartial` plus `finishRun` in einer je Lauf neu geöffneten leeren Seite; gleiche
      // Ergebnisse bei gleicher Herkunft, halbe Zeit. Vier Läufe je Aufruf trieben Proben auf dem CI-Runner an die 30 s. Fremde
      // Frames werden oben ausdrücklich abgewiesen.
      // Voller Regelsatz nur im ersten Durchgang: Themes und Modus ändern Farben, Schrift, Rundung und Dichte, nicht Struktur, Rollen oder
      // Namen. Danach nur die Regeln, die daran hängen (Überlauf über Schrift und Dichte). Messung: docs/architektur/oberflaeche.md.
      const axe = new AxeBuilder({ page }).setLegacyMode();
      if (scheme === 'light' && theme === 'calm') axe.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
      else axe.withRules(['color-contrast', 'link-in-text-block', 'scrollable-region-focusable']);
      const result = await axe.analyze();
      expect(result.violations.map(v => `${scheme}/${theme} ${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(([theme, mode]) => { const root = document.documentElement; root.dataset.theme = theme; if (mode) root.dataset.mode = mode; }, original);
}

export async function signIn(page: Page, email = ADMIN_EMAIL) {
  await page.goto('/de/anmelden');
  await page.getByLabel('E-Mail').fill(email);
  await page.getByLabel('Passwort', { exact: true }).fill(password());
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page).toHaveURL(/\/de$/);
}

export async function signOut(page: Page) {
  const button = page.getByRole('button', { name: 'Abmelden' });
  // React setzt onclick erst bei der Hydration. Vorher ist der Knopf schon sichtbar, aber der Klick geht verloren.
  await expect.poll(() => button.evaluate(el => typeof el.onclick)).toBe('function');
  await button.click();
  await expect(page).toHaveURL(/\/de\/anmelden$/);
}

/** Sammelt Konsolenfehler der Seite (z. B. React-Hydrationsfehler 418). */
export function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  return errors;
}

/** Alle Werte im sessionStorage der Seite, als ein Text. */
export async function sessionStorageText(page: Page): Promise<string> {
  return page.evaluate(() => Object.keys(sessionStorage).map(k => `${k}=${sessionStorage.getItem(k)}`).join('\n'));
}

/**
 * Sprache des Kontos im Tab „Konto“ wählen und speichern (Entscheid Oliver 23.10.2026: keine Sprachwahl im Kopf). Die Seite
 * wechselt auf denselben Tab in der neuen Sprache; offene Formulare halten ihren Inhalt.
 */
export async function saveAccountLanguage(page: Page, to: 'de' | 'en') {
  const de = new URL(page.url()).pathname.startsWith('/de/');
  await page.getByRole('combobox', { name: de ? 'Sprache des Kontos' : 'Account language' }).selectOption(to);
  await page.getByRole('button', { name: de ? 'Speichern' : 'Save', exact: true }).first().click();
  await expect(page).toHaveURL(to === 'de' ? /\/de\/einstellungen\/konto(\?.*)?$/ : /\/en\/settings\/account(\?.*)?$/);
}

/** Kontolöschung bleibt im normalen Konto-Tab geschlossen; Tests öffnen sie vor Formularaktionen. */
export async function openAccountDeletion(page: Page) {
  const panel = page.locator('details').filter({ has: page.locator('#confirm-delete') });
  if (await panel.getAttribute('open') === null) await panel.locator('summary').click();
}

// Set-Auswahl mit Suche (Spec TCG-27 §2a): nach der Hydrierung ein Knopf „Set“ mit Popover, Suchfeld und Liste; der Wert steht im
// versteckten Feld `set`. Der Knopf heißt „Set <gewählter Eintrag>“. `scope`: Formular oder Seite.
export const setPicker = (scope: Page | Locator) => scope.getByRole('button', { name: /^Set\s/ });
export const setValue = (scope: Page | Locator) => scope.locator('input[type="hidden"][name="set"]');
export async function setChoices(page: Page, scope: Page | Locator = page): Promise<string[]> {
  await setPicker(scope).click();
  const texts = await page.getByRole('listbox').getByRole('option').allTextContents();
  await page.keyboard.press('Escape');
  return texts;
}
export async function pickSet(page: Page, label: string, scope: Page | Locator = page): Promise<void> {
  await setPicker(scope).click();
  await page.getByRole('combobox', { name: /^(Set suchen|Search sets)$/ }).fill(label);
  await page.getByRole('listbox').getByRole('option', { name: label, exact: true }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
}
