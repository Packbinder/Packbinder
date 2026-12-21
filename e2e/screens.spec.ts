import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL, expectAccessible, setPicker, signIn } from './helpers';

// Bildschirm-Probe (docs/proofs/2026-11-05-bildschirme.md): Tablet, Fold und Handy quer, als Touch-Gerät. Konto mit langen Namen, angelegt in
// `seedE2EScreens`; das Fold nennt der Code nirgends, die Größen stehen nur hier.
const ACCOUNT = 'bildschirme@example.test';
const SIZES = [[820, 1180], [951, 585], [594, 368], [844, 390], [382, 580]] as const;
const LONG_CARD = 'Überraschungsbeutel-Sonderedition mit besonders langem Kartennamen';
const LONG_OWN = 'Überraschungsbeutel-Sonderedition Eigenes Sammlerprodukt mit Hülle';
// Jede Liste nennt einen Eintrag aus dem Testkonto und eine Aktion daran: Eine Liste, die gar nichts zeigt, darf nicht als passend durchgehen.
const LISTS = [
  { url: '/de/bestand/karten', entry: LONG_CARD, action: /bearbeiten$/ },
  { url: '/de/bestand/karten?sort=set', entry: 'Probekarte 2', action: /bearbeiten$/ },
  { url: '/de/bestand/produkte', entry: LONG_OWN, action: /bearbeiten$/ },
  { url: '/de/bestand/produkte?archiv=verkauft', entry: LONG_OWN, action: /^Verkauf von .* bearbeiten$/ },
  { url: '/de/bestand/karten?archiv=bestellt', entry: 'Probekarte 3', action: /ist eingetroffen$/ },
  { url: '/de/katalog/demo-game/produkte', entry: 'Prismatische Entwicklungsbox', action: /hinzufügen/ },
  { url: '/de/katalog/demo-game/karten?q=Probekarte', entry: 'Probekarte 1', action: /hinzufügen/ },
  { url: '/de/bestand/wunschliste', entry: 'Probekarte 1', action: /ändern$/ },
];
const LIST_PAGES = LISTS.map(list => list.url);
const FORM_PAGES = ['/de', '/de/bestand', '/de/bestand/hinweise', '/de/hinzufuegen', '/de/einstellungen/konto'];
const PHONE_PAGES = ['/de/katalog', '/de/katalog/demo-game', '/de/hinzufuegen/produkt', '/de/suche?q=Probe', '/de/einstellungen/aussehen', '/de/einstellungen/daten', '/de/einstellungen/addons'];
// Größen für Reflow: kleinstes iPhone und 390 px bei 125 % Textzoom.
const REFLOW = [[320, 568], [312, 676]] as const;
const touch = { hasTouch: true, isMobile: true };

async function expectNoSidewaysScroll(page: Page) {
  const sizes = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect.soft(sizes.scroll, page.url()).toBe(sizes.client);
}

/** Bedienelemente in Listen, die rechts oder im Tabellenrahmen abgeschnitten wären; Safari zeigt dort keinen Scrollbalken. */
async function expectActionsInView(page: Page) {
  const cut = await page.evaluate(() => {
    const shown = (el: Element) => el.getClientRects().length > 0;
    const width = document.documentElement.clientWidth;
    const frames = [...document.querySelectorAll('[data-slot=table]')].map(t => t.parentElement!).filter(shown).filter(f => f.scrollWidth > f.clientWidth + 1).map(f => `Tabelle ${f.scrollWidth - f.clientWidth} px zu breit`);
    const controls = [...document.querySelectorAll('main td :is(a, button), main li :is(a, button)')].filter(shown).filter(el => el.getBoundingClientRect().right > width + 1).map(el => el.getAttribute('aria-label') ?? el.textContent ?? '');
    return [...frames, ...controls];
  });
  expect.soft(cut, page.url()).toEqual([]);
}

/** Kachel oder Tabellenzeile des Eintrags samt Aktion ist zu sehen; eine Tabellenzeile hat alle Spalten. */
async function expectEntry(page: Page, list: typeof LISTS[number], form: 'tile' | 'row', timeout?: number) {
  const entry = page.getByRole('main').locator(form === 'tile' ? 'li' : 'tbody tr').filter({ hasText: list.entry }).filter({ visible: true }).filter({ has: page.getByRole(list.action.source.includes('hinzufügen') ? 'link' : 'button', { name: list.action }) }).first();
  await expect(entry, `${list.url}: ${list.entry}`).toBeVisible({ timeout });
  if (form === 'row') {
    const columns = await entry.locator('xpath=ancestor::table[1]').getByRole('columnheader').count();
    expect(await entry.locator('> td').count(), `${list.url}: vollständige Zeile`).toBe(columns);
  }
}

/** Text, der mit Auslassungspunkten endet, statt umzubrechen. */
async function expectNothingCut(page: Page) {
  const cut = await page.evaluate(() => [...document.querySelectorAll('main .truncate:not([aria-live])')].filter(el => el.getClientRects().length > 0 && el.scrollWidth > el.clientWidth + 1).map(el => el.textContent));
  expect.soft(cut, page.url()).toEqual([]);
}

/** Reihen, über die sich die Aktionen einer Tabellenzeile legen; die Spalte darf nicht auf ein Symbol schrumpfen. */
async function actionRows(page: Page) {
  return page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('[data-slot=table] tbody tr')].filter(row => row.getClientRects().length > 0).map(row => {
    const controls = [...row.querySelectorAll('td:last-child :is(a, button)')].filter(el => el.closest('details') === null);
    const middles = controls.map(el => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; }).sort((a, b) => a - b);
    // Knöpfe verschiedener Höhe stehen in einer Reihe wenige Pixel versetzt; eine neue Reihe beginnt erst mit einem Symbol Abstand.
    return middles.filter((middle, i) => i === 0 || middle - middles[i - 1] > 16).length;
  })));
}

/** Eingabefelder mit weniger als 16 px: Safari auf dem iPhone zoomt beim Tippen in sie hinein. */
async function expectFieldsReadable(page: Page) {
  const small = await page.evaluate(() => [...document.querySelectorAll('input:not([type=hidden], [type=checkbox], [type=radio], [type=file], [type=color]), select, textarea')]
    .filter(el => el.getClientRects().length > 0 && parseFloat(getComputedStyle(el).fontSize) < 16).map(el => el.id || el.getAttribute('name') || el.tagName));
  expect.soft(small, page.url()).toEqual([]);
}

/**
 * Ziele, deren Trefferfläche unter 44 px liegt. Gemessen wird, was der Finger trifft: `elementFromPoint` 22 px um die Mitte, auch für eine
 * Trefferfläche, die größer ist als die Optik, und für Häkchen, deren Beschriftung mitzählt. Verweise im Fließtext zählen nicht (WCAG 2.5.8, inline).
 */
async function smallTargets(page: Page, root = 'body') {
  return page.evaluate(scope => {
    const SELECTOR = 'a[href], button, input:not([type=hidden], [aria-hidden=true]), select, textarea, summary, [role=switch], label:has(> input[type=radio].sr-only)';
    const width = document.documentElement.clientWidth; const height = window.innerHeight;
    const name = (el: Element) => (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('name') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
    const inText = (el: Element) => el.matches('a') && getComputedStyle(el).display === 'inline' && !!el.closest('p, li');
    const small: string[] = [];
    for (const el of document.querySelector(scope)!.querySelectorAll(SELECTOR)) {
      if (!el.getClientRects().length || el.closest('.sr-only') || el.matches('.sr-only') || inText(el)) continue;
      // Häkchen und Radios treffen über ihre Beschriftung.
      const label = el.matches('input[type=checkbox], input[type=radio]') ? el.closest('label') : null;
      const before = (label ?? el).getBoundingClientRect();
      if (before.width >= 43.5 && before.height >= 43.5) continue;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const box = el.getBoundingClientRect(); const x = box.left + box.width / 2; const y = box.top + box.height / 2;
      const reaches = (px: number, py: number) => {
        if (px < 0 || py < 0 || px >= width || py >= height) return true;
        const hit = document.elementFromPoint(px, py);
        return !!hit && (el === hit || el.contains(hit) || hit.closest('label')?.control === el);
      };
      if (![[21.5, 0], [-21.5, 0], [0, 21.5], [0, -21.5]].every(([dx, dy]) => reaches(x + dx, y + dy))) small.push(`${Math.round(box.width)}×${Math.round(box.height)} ${el.tagName.toLowerCase()} ${name(el)}`);
    }
    window.scrollTo(0, 0);
    return small;
  }, root);
}

/**
 * Vergrößerte Trefferflächen (`hit-area`), die in ein anderes Bedienziel oder dessen Trefferfläche ragen: Dort träfe ein Tap das Falsche.
 * Verglichen wird seitenweit in Seitenkoordinaten, die feste Leiste nur mit sich selbst.
 */
async function overlappingTargets(page: Page) {
  return page.evaluate(() => {
    const SELECTOR = 'a[href], button, input:not([type=hidden], [aria-hidden=true]), select, textarea, summary, [role=switch], label:has(> input)';
    const name = (el: Element) => (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('name') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30);
    const fixed = (el: Element) => { for (let at: Element | null = el; at; at = at.parentElement) if (getComputedStyle(at).position === 'fixed') return true; return false; };
    const targets = [...document.querySelectorAll(SELECTOR)].filter(el => el.checkVisibility() && !el.closest('.sr-only') && !el.matches('.sr-only')).map(el => {
      const box = el.getBoundingClientRect(); const left = box.left + window.scrollX; const top = box.top + window.scrollY;
      const enlarged = getComputedStyle(el, '::after').position === 'absolute' && getComputedStyle(el).position === 'relative' && getComputedStyle(el, '::after').content !== 'none';
      const width = enlarged ? Math.max(box.width, 44) : box.width; const height = enlarged ? Math.max(box.height, 44) : box.height;
      return { el, enlarged, fixed: fixed(el), left: left + box.width / 2 - width / 2, top: top + box.height / 2 - height / 2, right: left + box.width / 2 + width / 2, bottom: top + box.height / 2 + height / 2 };
    });
    const found = new Set<string>();
    for (const a of targets.filter(t => t.enlarged)) for (const b of targets) {
      if (a === b || a.fixed !== b.fixed || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left); const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 0.5 && y > 0.5) found.add(`${name(a.el)} ragt ${Math.round(x)}×${Math.round(y)} in ${name(b.el)}`);
    }
    return [...found];
  });
}

async function setPage(page: Page) {
  await page.goto('/de/katalog/demo-game');
  return (await page.getByRole('link', { name: /Probeset/ }).first().getAttribute('href'))!;
}

for (const [width, height] of SIZES) {
  test.describe(`${width} × ${height}`, () => {
    test.use({ ...touch, viewport: { width, height } });

    test('lists fit the width and keep their actions in view, also with long names', async ({ page }) => {
      await signIn(page, ACCOUNT);
      for (const list of LISTS) {
        await page.goto(list.url);
        await expectEntry(page, list, 'tile');
        await expectNoSidewaysScroll(page);
        await expectActionsInView(page);
        await expectFieldsReadable(page);
      }
      await page.goto(await setPage(page));
      await expectEntry(page, { url: 'Set', entry: 'Probekarte 1', action: /hinzufügen/ }, 'tile');
      await expectNoSidewaysScroll(page);
      await expectActionsInView(page);
    });

    test('forms fit the width and use 16 px fields', async ({ page }) => {
      await signIn(page, ACCOUNT);
      for (const url of FORM_PAGES) {
        await page.goto(url);
        await expectNoSidewaysScroll(page);
        await expectFieldsReadable(page);
      }
    });

    test('„Wunsch ändern“ reaches Save, and the close button stays in view while scrolling', async ({ page }) => {
      await signIn(page, ACCOUNT);
      await page.goto('/de/bestand/wunschliste');
      await page.getByRole('button', { name: 'Probekarte 1 ändern' }).filter({ visible: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Probekarte 1 ändern' });
      const close = dialog.getByRole('button', { name: 'Schließen' });
      await expect(close).toBeInViewport({ ratio: 1 });
      const save = dialog.getByRole('button', { name: 'Speichern' });
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeInViewport({ ratio: 1 });
      await expect(close).toBeInViewport({ ratio: 1 });
    });
  });
}

test.describe('phone: targets', () => {
  test.use({ ...touch, viewport: { width: 390, height: 844 } });

  test('collection pages have 44 px targets', async ({ page }) => {
    await signIn(page, ACCOUNT);
    for (const url of [...LIST_PAGES, ...FORM_PAGES]) {
      await page.goto(url);
      expect.soft(await smallTargets(page), url).toEqual([]);
      expect.soft(await overlappingTargets(page), url).toEqual([]);
    }
  });

  test('the denser theme Album keeps 44 px targets', async ({ page }) => {
    await signIn(page, ACCOUNT);
    for (const url of ['/de/bestand/karten', '/de/hinzufuegen', '/de/einstellungen/konto']) {
      await page.goto(url);
      await page.evaluate(() => { document.documentElement.dataset.theme = 'album'; });
      expect.soft(await smallTargets(page), url).toEqual([]);
    }
  });

  test('a tap on the lower edge of a tile opens the tile, not the archive link below', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand');
    const tile = page.getByRole('main').getByRole('link', { name: /^Produkte/ }).first();
    await tile.scrollIntoViewIfNeeded();
    const box = (await tile.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 1.5);
    await expect(page).toHaveURL(/\/de\/bestand\/produkte$/);
  });

  test('a history opens in a tile by touch and stays inside the page', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand/karten');
    await page.getByRole('main').getByRole('listitem').locator('summary').filter({ hasText: 'Verlauf' }).first().tap();
    await expect(page.getByRole('main').locator('li svg[role="img"]').first()).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('catalog, add and settings pages have 44 px targets', async ({ page }) => {
    await signIn(page, ACCOUNT);
    for (const url of [...PHONE_PAGES, await setPage(page)]) {
      await page.goto(url);
      expect.soft(await smallTargets(page), url).toEqual([]);
      expect.soft(await overlappingTargets(page), url).toEqual([]);
    }
  });

  test('administration has 44 px targets', async ({ page }) => {
    await signIn(page, ADMIN_EMAIL);
    for (const url of ['/de/einstellungen/verwaltung', '/de/einstellungen/verwaltung/konten', '/de/einstellungen/verwaltung/protokoll', '/de/einstellungen/verwaltung/themes']) {
      await page.goto(url);
      expect.soft(await smallTargets(page), url).toEqual([]);
      expect.soft(await overlappingTargets(page), url).toEqual([]);
    }
  });

  test('a dialog has 44 px targets', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand/wunschliste');
    await page.getByRole('button', { name: 'Probekarte 1 ändern' }).filter({ visible: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect.soft(await smallTargets(page, '[role=dialog]')).toEqual([]);
  });

  test('sign-in has 44 px targets', async ({ page }) => {
    await page.goto('/de/anmelden');
    await expect(page.getByRole('button', { name: 'Anmelden', exact: true })).toBeVisible();
    expect.soft(await smallTargets(page)).toEqual([]);
    expect.soft(await overlappingTargets(page)).toEqual([]);
  });
});

test.describe('phone: list first', () => {
  for (const [width, height] of [[382, 580], [390, 844]] as const) {
    test.describe(`${width} × ${height}`, () => {
      test.use({ ...touch, viewport: { width, height } });

      for (const url of ['/de/bestand/karten', '/de/bestand/produkte', '/de/bestand/wunschliste']) {
        test(`${url}: the first entry is in view, filters are collapsed`, async ({ page }) => {
          await signIn(page, ACCOUNT);
          await page.goto(url);
          await expect(page.getByRole('main').getByRole('listitem').filter({ has: page.getByRole('heading') }).first()).toBeInViewport();
          await expect(page.getByRole('combobox').first()).toBeHidden();
        });
      }
    });
  }

  test.describe('active filters', () => {
    test.use({ ...touch, viewport: { width: 390, height: 844 } });

    test('stay readable while collapsed, and the filter opens', async ({ page }) => {
      await signIn(page, ACCOUNT);
      await page.goto('/de/bestand/karten?sort=name');
      const summary = page.getByRole('main').locator('summary').filter({ hasText: 'Filter' });
      await expect(summary).toContainText('Name');
      await summary.click();
      await expect(page.getByRole('combobox', { name: 'Sortierung' })).toHaveValue('name');
      await expect(page.getByRole('button', { name: 'Anzeigen' })).toBeVisible();
    });
  });

  test('from 768 px the filter is simply there', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand/karten');
    await expect(page.getByRole('combobox', { name: 'Sortierung' })).toBeVisible();
    await expect(page.getByRole('main').locator('summary').filter({ hasText: 'Filter' })).toBeHidden();
  });
});

test.describe('reflow on the smallest phones', () => {
  for (const [width, height] of REFLOW) {
    test.describe(`${width} × ${height}`, () => {
      test.use({ ...touch, viewport: { width, height } });

      test('lists', async ({ page }) => {
        await signIn(page, ACCOUNT);
        for (const list of LISTS) {
          await page.goto(list.url);
          await expectEntry(page, list, 'tile');
          await expectNoSidewaysScroll(page);
          await expectActionsInView(page);
          await expectNothingCut(page);
        }
      });

      test('other pages', async ({ page }) => {
        await signIn(page, ACCOUNT);
        for (const url of [...FORM_PAGES, ...PHONE_PAGES]) {
          await page.goto(url);
          await expectNoSidewaysScroll(page);
          await expectNothingCut(page);
        }
      });

      test('administration', async ({ page }) => {
        await signIn(page, ADMIN_EMAIL);
        for (const url of ['/de/einstellungen/verwaltung', '/de/einstellungen/verwaltung/konten', '/de/einstellungen/verwaltung/protokoll']) {
          await page.goto(url);
          await expectNoSidewaysScroll(page);
        }
      });
    });
  }
});

test.describe('phone: dialog „Eingetroffen“', () => {
  for (const [width, height] of [[320, 568], [844, 390]] as const) {
    test(`${width} × ${height}`, async ({ browser }) => {
      const context = await browser.newContext({ ...touch, viewport: { width, height }, locale: 'de-DE' });
      const page = await context.newPage();
      await signIn(page, ACCOUNT);
      await page.goto('/de/bestand/karten?archiv=bestellt');
      await page.getByRole('button', { name: /ist eingetroffen/ }).filter({ visible: true }).first().click();
      const dialog = page.getByRole('dialog');
      const submit = dialog.getByRole('button', { name: 'Eingetroffen' });
      await submit.scrollIntoViewIfNeeded();
      await expect(submit).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole('button', { name: 'Schließen' })).toBeInViewport({ ratio: 1 });
      await context.close();
    });
  }
});

test.describe('the probe itself', () => {
  test.use(touch);

  test('a hidden list fails the check, as tile and as table', async ({ page }) => {
    await signIn(page, ACCOUNT);
    for (const [width, form] of [[390, 'tile'], [1280, 'row']] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(LISTS[0].url);
      await expectEntry(page, LISTS[0], form);
      await page.addStyleTag({ content: 'main ul, main table { display: none !important; }' });
      await expect(expectEntry(page, LISTS[0], form, 500)).rejects.toThrow();
    }
  });
});

test.describe('dialog: keyboard', () => {
  test.use({ viewport: { width: 594, height: 368 } });

  test('Tab and Shift+Tab across both ends keep the focused element in view', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand/wunschliste');
    await page.getByRole('button', { name: 'Probekarte 1 ändern' }).filter({ visible: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const focused = () => page.evaluate(() => {
      const el = document.activeElement!; const box = el.getBoundingClientRect(); const frame = el.closest('[role=dialog]')!.getBoundingClientRect();
      return { name: el.getAttribute('aria-label') ?? el.id ?? el.tagName, top: box.top, bottom: box.bottom, inside: box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1 };
    });
    for (const key of ['Tab', 'Shift+Tab']) {
      // Zwei Runden: über das Ende hinaus und wieder hinein.
      for (let i = 0; i < 16; i++) {
        await page.keyboard.press(key);
        const now = await focused();
        expect.soft(now.inside, `${key} ${i}: ${now.name} bei ${Math.round(now.top)}–${Math.round(now.bottom)}`).toBe(true);
      }
    }
  });
});

test.describe('tables from 1024 px', () => {
  test.use(touch);
  for (const [width, height] of [[1024, 1366], [1366, 1024]] as const) {
    test(`${width} × ${height}: long names wrap, the actions and an opened history stay in view`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await signIn(page, ACCOUNT);
      for (const list of LISTS) {
        await page.goto(list.url);
        await expectEntry(page, list, 'row');
        await expectActionsInView(page);
        expect.soft(await actionRows(page), page.url()).toBeLessThanOrEqual(2);
      }
      await page.goto('/de/bestand/karten');
      await page.getByRole('row').locator('summary').filter({ hasText: 'Verlauf' }).first().click();
      await expect(page.locator('main td svg[role="img"]').first()).toBeVisible();
      await expectActionsInView(page);
    });
  }
});

test('administration: the job log fits at every width', async ({ page }) => {
  await signIn(page, ADMIN_EMAIL);
  for (const [width, height] of [[820, 1180], [1024, 1366]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/de/einstellungen/verwaltung/protokoll');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSidewaysScroll(page);
  }
});

test.describe('low screens (up to 480 px high)', () => {
  test.use({ ...touch, viewport: { width: 594, height: 368 } });

  test('head and save button do not stick, the bar is 44 px high and keeps its labels for screen readers', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/hinzufuegen');
    const head = await page.locator('body header').filter({ visible: true }).first().evaluate(el => getComputedStyle(el).position);
    expect(head).toBe('static');
    const bar = page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true });
    expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(45);
    await expect(bar.getByRole('link', { name: /Bestand/ })).toBeVisible();
    const labelBox = await bar.getByText('Katalog').evaluate(el => el.getBoundingClientRect().height);
    expect(labelBox).toBeLessThanOrEqual(1);
    const submit = page.locator('main form').getByRole('button', { name: 'Speichern' }).locator('xpath=..');
    expect(await submit.first().evaluate(el => getComputedStyle(el).position)).toBe('static');
    await expectAccessible(page);
  });

  test('a scrolling dialog passes axe', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand/wunschliste');
    await page.getByRole('button', { name: 'Probekarte 1 ändern' }).filter({ visible: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectAccessible(page);
  });
});

test.describe('touch sizes', () => {
  test.use({ ...touch, viewport: { width: 1366, height: 1024 } });

  test('on touch: the close button and action icons are 44 px with a gap', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand/karten');
    const row = page.getByRole('row').filter({ hasText: LONG_CARD });
    const edit = (await row.getByRole('button', { name: new RegExp('bearbeiten') }).boundingBox())!;
    expect(edit.width).toBeGreaterThanOrEqual(44);
    expect(edit.height).toBeGreaterThanOrEqual(44);
    await row.getByRole('button', { name: new RegExp('bearbeiten') }).click();
    const close = (await page.getByRole('dialog').getByRole('button', { name: 'Schließen' }).boundingBox())!;
    expect(close.width).toBeGreaterThanOrEqual(44);
    expect(close.height).toBeGreaterThanOrEqual(44);
  });

  test('removing a wish does not ask first, so it stays away from „ändern“', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand/wunschliste');
    const row = page.getByRole('row').filter({ hasText: 'Probekarte 1' });
    const remove = (await row.getByRole('button', { name: /entfernen/ }).boundingBox())!;
    const edit = (await row.getByRole('button', { name: /ändern/ }).boundingBox())!;
    expect(edit.x - (remove.x + remove.width)).toBeGreaterThanOrEqual(12);
  });
});

test('with a mouse the table stays dense: icons keep 32 px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, ACCOUNT);
  await page.goto('/de/bestand/karten');
  const edit = (await page.getByRole('row').filter({ hasText: LONG_OWN.slice(0, 20) }).first().getByRole('button', { name: /bearbeiten/ }).boundingBox())!;
  expect(edit.width).toBe(32);
  await page.setViewportSize({ width: 1024, height: 900 });
  for (const list of LISTS) {
    await page.goto(list.url);
    await expectEntry(page, list, 'row');
    expect.soft(await actionRows(page), `${list.url}: Reihen der Aktionen mit der Maus`).toBe(1);
  }
});

test('condition is spelled out in the table', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, ACCOUNT);
  await page.goto('/de/bestand/karten');
  await expect(page.getByRole('row').filter({ hasText: LONG_CARD })).toContainText('Near Mint');
});

test('the filter button is as high as the fields next to it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, ACCOUNT);
  await page.goto('/de/bestand/karten');
  const button = (await page.getByRole('button', { name: 'Anzeigen' }).boundingBox())!;
  const field = (await page.getByRole('combobox').first().boundingBox())!;
  expect(button.height).toBe(field.height);
});

test.describe('catalog tiles', () => {
  test.use({ ...touch, viewport: { width: 360, height: 740 } });

  test('a long name wraps, the buttons get their own line', async ({ page }) => {
    await signIn(page, ACCOUNT);
    for (const url of ['/de/katalog/demo-game/produkte', '/de/katalog/demo-game/karten', await setPage(page)]) {
      await page.goto(url);
      await expectNoSidewaysScroll(page);
      await expectActionsInView(page);
    }
    await page.goto('/de/katalog/demo-game/produkte');
    const tile = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Prismatische Entwicklungsbox/ }) });
    const title = (await tile.getByRole('heading').boundingBox())!;
    const add = (await tile.getByRole('link', { name: /hinzufügen/ }).boundingBox())!;
    expect(add.y).toBeGreaterThanOrEqual(title.y + title.height);
  });
});

// Katalog-Filter (Spec Katalog-Filter §4): sechs Elemente im Formular. Die langen Auswahltexte setzt der Test ein, die Breite eines Auswahlfelds folgt dem längsten Eintrag.
test.describe('catalog filter at 640 px', () => {
  test.use({ ...touch, viewport: { width: 640, height: 900 } });

  test('six form elements with long options: nothing runs off the side, targets stay 44 px', async ({ page }) => {
    await signIn(page, ACCOUNT);
    for (const url of ['/de/katalog/demo-game/karten', '/de/katalog/demo-game/produkte']) {
      await page.goto(url);
      const form = page.getByRole('form', { name: 'Liste filtern' });
      // Das Set ist seit TCG-27 ein Knopf mit Suche (`aria-haspopup=listbox`); das Sortierfeld trägt die Richtung im Text.
      await expect(form.locator('input[type=search], select, button[type=submit], button[aria-haspopup=listbox]'), url).toHaveCount(6);
      await form.evaluate(el => {
        const long = 'Überraschungsbeutel-Sonderedition mit besonders langem Auswahltext der Quelle';
        for (const select of el.querySelectorAll('select')) { select.add(new Option(long, 'long')); select.value = 'long'; }
        for (const label of el.querySelectorAll('button[aria-haspopup=listbox] > span')) label.textContent = long;
      });
      await expectNoSidewaysScroll(page);
      expect.soft(await smallTargets(page), url).toEqual([]);
      expect.soft(await overlappingTargets(page), url).toEqual([]);
    }
  });
});

// Set-Auswahl mit Suche am Handy (Spec TCG-27 §2a): geöffnet volle Breite unter dem Feld, nichts läuft seitlich heraus, Einträge 44 px.
test.describe('set search on the phone', () => {
  test.use({ ...touch, viewport: { width: 390, height: 844 } });

  test('open set search: no sideways scroll, 44 px entries, the search field does not zoom', async ({ page }) => {
    await signIn(page, ACCOUNT);
    for (const url of ['/de/katalog/demo-game/karten', '/de/bestand/karten']) {
      await page.goto(url);
      // Im Bestand ist der Filter am Handy eingeklappt.
      if (url.includes('bestand')) await page.locator('summary', { hasText: 'Filter' }).first().click();
      await setPicker(page).click();
      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      await expectNoSidewaysScroll(page);
      for (const box of await list.getByRole('option').evaluateAll(items => items.map(item => item.getBoundingClientRect().height))) expect.soft(box, url).toBeGreaterThanOrEqual(43.5);
      expect.soft(await smallTargets(page, '[data-radix-popper-content-wrapper]'), url).toEqual([]);
      expect(await page.getByRole('combobox', { name: 'Set suchen' }).evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      await page.keyboard.press('Escape');
    }
  });
});

test('sign-in on a low screen: the page starts close to the top edge', async ({ page }) => {
  await page.setViewportSize({ width: 594, height: 368 });
  await page.goto('/de/anmelden');
  const heading = (await page.getByRole('main').getByRole('heading').first().boundingBox())!;
  expect(heading.y).toBeLessThanOrEqual(72);
});

test.describe('tablet menu targets', () => {
  test.use({ ...touch, viewport: { width: 820, height: 1180 } });
  test('the upper menu links have 44 px touch targets', async ({ page }, info) => {
    await signIn(page);
    const links = page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true }).getByRole('link');
    await expect(links.first()).toBeVisible();
    for (const link of await links.all()) {
      const box = await link.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: info.outputPath('tablet-menu-touch.png'), fullPage: true });
  });
});

test.describe('iPhone safe areas', () => {
  test.use({ ...touch, viewport: { width: 393, height: 852 } });

  test('viewport allows the safe-area insets without disabling zoom', async ({ page }) => {
    await page.goto('/de/anmelden');
    const viewport = page.locator('meta[name="viewport"]');
    await expect(viewport).toHaveAttribute('content', /viewport-fit=cover/);
    await expect(viewport).not.toHaveAttribute('content', /user-scalable=no|maximum-scale=1(?:,|$)/);
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"][content="black-translucent"]')).toHaveCount(0);
  });

  test('menu, save button, footer and head respect simulated insets', async ({ page }, info) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/hinzufuegen');
    // Desktop WebKit has no physical notch. Override the same variables that read env() on iOS.
    await page.addStyleTag({ content: ':root { --safe-area-top: 47px; --safe-area-bottom: 34px; --safe-area-left: 20px; --safe-area-right: 20px; }' });
    const bar = page.getByRole('navigation', { name: 'Hauptmenü' }).filter({ visible: true });
    await page.screenshot({ path: info.outputPath('iphone-safe-area.png') });
    await expect(bar).toHaveCSS('padding-bottom', '34px');
    await expect(bar).toHaveCSS('padding-left', '20px');
    await expect(bar).toHaveCSS('padding-right', '20px');
    const head = page.locator('body header').filter({ visible: true }).first();
    expect((await head.boundingBox())!.y).toBeGreaterThanOrEqual(47);
    const save = page.locator('main form').getByRole('button', { name: 'Speichern' }).first().locator('xpath=..');
    const bottom = await save.evaluate(el => parseFloat(getComputedStyle(el).bottom));
    expect(bottom).toBeGreaterThanOrEqual((await bar.boundingBox())!.height);
    // The final footer content can scroll clear of the fixed bar, including the inset.
    const footer = page.locator('body footer').last();
    expect(await footer.evaluate(el => parseFloat(getComputedStyle(el).paddingBottom))).toBeGreaterThanOrEqual((await bar.boundingBox())!.height);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect((await head.boundingBox())!.y).toBeGreaterThanOrEqual(47);
    await page.screenshot({ path: info.outputPath('iphone-safe-area-after.png'), fullPage: true });
  });

  test('a bottom dialog keeps its controls above the home indicator', async ({ page }) => {
    await signIn(page, ACCOUNT);
    await page.goto('/de/bestand/wunschliste');
    await page.addStyleTag({ content: ':root { --safe-area-top: 47px; --safe-area-bottom: 34px; --safe-area-left: 20px; --safe-area-right: 20px; }' });
    await page.getByRole('button', { name: 'Probekarte 1 ändern' }).filter({ visible: true }).click();
    const dialog = page.getByRole('dialog');
    const box = (await dialog.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(47);
    expect(box.x).toBeGreaterThanOrEqual(20);
    expect(box.y + box.height).toBeLessThanOrEqual(852 - 34);
  });

  test('catalog rows load add forms only when a collector opens them', async ({ page }) => {
    await signIn(page, ACCOUNT);
    const prefetched: string[] = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname === '/de/hinzufuegen' && url.searchParams.has('item') && request.headers()['next-router-prefetch']) prefetched.push(url.pathname);
    });
    await page.goto('/de/katalog/demo-game/karten');
    for (let i = 0; i < 6; i++) { await page.evaluate(() => window.scrollBy(0, 600)); await page.waitForTimeout(150); }
    await page.waitForTimeout(2000);
    expect(prefetched).toEqual([]);
    const add = page.getByRole('link', { name: /hinzufügen$/ }).filter({ visible: true }).first();
    await add.click();
    await expect(page).toHaveURL(/\/de\/hinzufuegen\?item=/);
    await expect(page.getByRole('button', { name: 'Speichern' })).toBeVisible();
  });

  test('long catalog and collection lists do not prefetch row or paging destinations', async ({ page }) => {
    await signIn(page, ACCOUNT);
    const key = (value: string) => { const url = new URL(value, page.url()); url.searchParams.delete('_rsc'); url.searchParams.sort(); return url.pathname + url.search; };
    const requests: string[] = [];
    page.on('request', request => { if (request.headers()['next-router-prefetch']) requests.push(key(request.url())); });
    for (const route of ['/de/katalog/demo-game/karten', '/de/katalog/demo-game', '/de/bestand/karten?sort=set', '/de/bestand/wunschliste']) {
      requests.length = 0;
      await page.goto(route);
      const destinationsOnPage = page.locator('main li a:not(nav a), main tbody a:not(nav a), main nav[aria-label="Seiten"] a');
      // Die Liste kann nach goto noch unter Suspense laden. Auch Ziele der ausgeblendeten Ansicht mitprüfen.
      await expect(destinationsOnPage.filter({ visible: true }).first(), route).toBeVisible();
      const links = await destinationsOnPage.evaluateAll(els => els.map(el => (el as HTMLAnchorElement).href));
      expect(links.length, route).toBeGreaterThan(0);
      for (let i = 0; i < 4; i++) { await page.evaluate(() => window.scrollBy(0, 800)); await page.waitForTimeout(150); }
      await page.waitForTimeout(2000);
      const destinations = new Set(links.map(key));
      expect(requests.filter(url => destinations.has(url)), route).toEqual([]);
    }
  });

});

test('Bestandsbuch: large amounts fit 390, 320 and 312 px; list images stay 56 px in compact', async ({ page }) => {
  await signIn(page);
  await page.goto('/de/einstellungen/verwaltung/bausteine');
  for (const width of [390, 320, 312]) {
    await page.setViewportSize({ width, height: 844 });
    for (const compact of [false, true]) {
      await page.evaluate(value => document.documentElement.style.setProperty('--density-spacing', value ? '0.225rem' : '0.25rem'), compact);
      await page.evaluate(() => document.fonts.ready);
      for (const minor of [123456789, 12345678900]) {
        const figure = page.locator(`[data-gallery-amount="${minor}"] [data-figure]`);
        await expect(figure).toBeVisible();
        await expect.poll(() => figure.evaluate(el => el.getBoundingClientRect().width <= el.parentElement!.clientWidth + 1)).toBe(true);
        expect(await figure.evaluate(el => getComputedStyle(el).whiteSpace)).toBe('nowrap');
        if (width === 312 && minor === 12345678900) {
          await expect(figure).toHaveAttribute('data-fit', 'title');
          await expect(figure).toHaveCSS('font-size', '28px');
        }
      }
      const entry = page.locator('[data-gallery-id="entry"]');
      const name = entry.locator('h3:visible');
      await expect(name).toBeVisible();
      expect((await name.boundingBox())!.width).toBeGreaterThanOrEqual(130);
      const cut = await entry.locator('li :is(button, [data-money])').evaluateAll(elements => elements.filter(el => el.checkVisibility() && el.getBoundingClientRect().right > document.documentElement.clientWidth).length);
      expect(cut).toBe(0);
      await expectNoSidewaysScroll(page);
    }
  }
  // Auch eine kleine Zahl muss in der Hauptstufe bleiben; Rundung der Layoutbreite ist kein Platzmangel.
  await page.goto('/de');
  const normalAmount = page.locator('[data-figure]').first();
  for (const width of [390, 320, 312]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(normalAmount).toHaveAttribute('data-fit', 'figure');
    expect(await normalAmount.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(40);
  }
  await page.context().clearCookies();
  await signIn(page, ACCOUNT);
  await page.goto('/de/bestand/karten?gegradet=1');
  await expect(page.getByText('Set und „Nur gegradet“ ändern diese Summe nicht.', { exact: false })).toBeVisible();
  await page.evaluate(() => document.documentElement.style.setProperty('--density-spacing', '0.225rem'));
  const images = page.locator('.item-image-list:visible');
  expect(await images.count()).toBeGreaterThan(0);
  for (const image of await images.all()) {
    const box = await image.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(56);
    expect(box!.width / box!.height).toBeCloseTo(5 / 7, 2);
  }
});
