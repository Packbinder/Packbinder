import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { calendarDay } from './pricing/day';
import { E2E_LONG_PRODUCT, e2eCatalog, e2eToggleGames } from '../../tests/contract/fixtures/ok-full/e2e';
import { applyBatch, createApplyRun } from './catalog/apply';
import { requestPackageRun } from './catalog/job';
import { runE2EPricesInWorker } from './catalog/worker-client';
import type { Db } from './db/client';
import { runInTransaction } from './db/tx';
import { gameModules } from './modules/games';
import { bootstrapOpen, setupStatus } from './setup/state';
import { sourceModules } from './modules/sources';
import type { Runtime } from './runtime';
import { addEntry } from './collection/commands';
import { addWish, updateWish } from './collection/wishlist';
import { savePriceAlertSettings } from './pricing/alerts';
import { saveMonthlyReport } from './pricing/monthly-report';
import { claimMonthlyReport } from './pricing/repo/monthly-report';
import { collectionTransaction } from './collection/transaction';
import type { UserContext } from './auth/types';
import { importPlan } from './exchange/import';
import type { ImportPending } from './exchange/import-plan';
import { importPendingOrders, parsePendingFile, PENDING_FILE_FORMAT } from './exchange/pending-import';
import { setRegistrationOpen, signUpServer } from './auth/policy';
import { confirmE2EAccounts, backdateE2EAccount, backdateE2EOwnership, backdateE2ERestoredOwnership, e2eAccountByEmail, e2eAdminAccount, e2eCard, e2eItemByName, enableE2EGames, seedE2ECalendar, seedE2EReviewSnapshots, seedE2ESetAlias } from './userdata/instance/e2e-seed';

// E2E-Testdaten (Plan M5, A4), nur beim Start mit E2E_SEED=1: Spiele aus E2E_SEED_GAMES einschalten, Paket einlesen,
// synthetische Preise über den Worker in die Preisdateien schreiben. Mails nimmt `e2eMailFetch` an, ohne sie zu verschicken.
export async function seedForE2E(runtime: Runtime, gameList: string): Promise<void> {
  const games = runInTransaction(runtime.db, tx => enableE2EGames(tx, gameList.split(',').filter(Boolean)));
  try { await requestPackageRun(runtime.scheduler); }
  catch (error) { console.warn(`Packbinder: E2E-Paketlauf: ${error instanceof Error ? error.message : 'Fehler'}`); }
  const today = calendarDay(new Date(), runtime.config.timezone);
  // Katalog vor den Preisen: auch die synthetischen Karten der Katalog-Ansicht bekommen Preispunkte. Spiele aus
  // `e2eToggleGames` bekommen ihren Katalog ausgeschaltet; der Katalog-Test schaltet sie selbst ein und wieder aus.
  const catalog = await seedE2ECatalog(runtime.db, { games: [...games, ...e2eToggleGames], dataDir: runtime.config.dataDir });
  runInTransaction(runtime.db, tx => seedE2ESetAlias(tx));
  if (games.includes('demo-game')) runInTransaction(runtime.db, tx => seedE2ECalendar(tx, 'demo-game', today));
  // Preise schreibt nur der Worker, über den Import-Weg der Preisdatei (Spec Preise §4.1).
  const result = await runE2EPricesInWorker(games, today, new AbortController().signal);
  console.warn(`Packbinder: E2E-Testdaten für ${games.join(', ') || 'keine Spiele'}: ${result.pricePoints} Preispunkte, ${catalog.sealed} Sealed, ${catalog.cards} Karten, ${catalog.productLists} Produktlisten`);
}

/**
 * E2E-Katalog fürs URL-Lernen (Plan M5, A4/B3): synthetische Sealed-Objekte über den normalen Aufnahmeweg und die
 * synthetische Produktliste im Quellen-Cache, unter der Adresse, die das Quellen-Modul selbst liest. Kein Abruf.
 */
export async function seedE2ECatalog(db: Db, opts: { games: string[]; dataDir: string }): Promise<{ sealed: number; cards: number; productLists: number }> {
  let sealed = 0; let cards = 0; let productLists = 0;
  for (const game of gameModules().filter(g => opts.games.includes(g.manifest.id) && e2eCatalog[g.manifest.id])) {
    const data = e2eCatalog[game.manifest.id];
    applyBatch(db, createApplyRun(game, { now: new Date() }), [...data.cards ?? [], ...data.sealed]);
    sealed += data.sealed.length; cards += (data.cards ?? []).filter(r => r.type === 'card').length;
    for (const [sourceId, list] of Object.entries(data.productLists)) {
      const source = sourceModules().find(s => s.id === sourceId);
      const urls: string[] = [];
      await source?.cachedProductList?.({ signal: new AbortController().signal, async readCachedJson(url) { urls.push(url); return null; } }, game.manifest.sources[sourceId] ?? {});
      for (const url of urls) {
        const folder = join(opts.dataDir, 'cache/sources', encodeURIComponent(sourceId));
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, `${createHash('sha256').update(url).digest('hex')}.json`), JSON.stringify({ etag: null, modified: null, data: list }));
        productLists++;
      }
    }
  }
  return { sealed, cards, productLists };
}

export const E2E_SECOND_EMAIL = 'zweit@example.test';
// Zwei Konten nur für die Katalog-Ansicht (eigener Stand, fremdes Objekt und fremde Variante), ohne Posten angelegt.
export const E2E_CATALOG_EMAILS = ['katalog-a@example.test', 'katalog-b@example.test'];
export const E2E_NEW_EMAIL = 'neu@example.test';
// Konto für Währungen (Plan Preise T4.7a): wählt im Test EUR und USD, ohne Posten angelegt.
export const E2E_CURRENCY_EMAIL = 'waehrung@example.test';
// Konto für den Öffnen-Ablauf Display → Booster → Karten (Nachbesserung PR #59): ohne Posten, damit das Archiv ohne aktive Posten prüfbar ist.
export const E2E_OPEN_EMAIL = 'oeffnen@example.test';
// Konto für die Liste „Zu klären“ (Nachtrag Abgleich §2, K3): zwei offene Zeilen und ein zurückgehaltenes eigenes Produkt aus einem
// synthetischen Import, sonst leer.
export const E2E_PENDING_EMAIL = 'klaeren@example.test';
// Konto für Verkaufen (Spec Verkaufen §4): ohne Posten, damit Archiv „verkauft“ und Kachel nur den Verkauf des Tests zeigen.
export const E2E_SALE_EMAIL = 'verkaufen@example.test';
// Konto für die Wunschliste (Spec Wunschliste §6): ohne Posten und ohne Wünsche.
export const E2E_WISH_EMAIL = 'wunsch@example.test';
// Konto für den Privatmodus (Spec Privatmodus §6): ohne Posten; der Test kauft und verkauft selbst.
export const E2E_PRIVACY_EMAIL = 'privat@example.test';
// Konto für den Rückblick (Spec Rückblick §6): nur Tagesstände im letzten abgeschlossenen und im Monat davor.
export const E2E_REVIEW_EMAIL = 'rueckblick@example.test';
// Konto für den Status „bestellt“ (Spec Bestellt §5): ohne Posten.
export const E2E_ORDERED_EMAIL = 'bestellt@example.test';
// Konto für den CSV-Import (Spec CSV §5): ohne Posten und ohne Zeilen in „Zu klären“.
export const E2E_CSV_EMAIL = 'csv@example.test';
// Konto für den Abschlag (Spec Abschlag §5): ohne Posten und ohne Regeln.
export const E2E_RULES_EMAIL = 'abschlag@example.test';
// Konto für das Grading (Spec Grading §5): ohne Posten.
export const E2E_GRADING_EMAIL = 'grading@example.test';
// Konten für die Preis-Hinweise (Spec Preis-Hinweise §4): eines mit einer Karte, Besitz vor dem Anfangstag; eines ohne Posten und ohne Wünsche.
export const E2E_ALERTS_EMAIL = 'hinweise@example.test';
export const E2E_TARGET_EMAIL = 'zielpreis@example.test';
// Konto für die Bildschirm-Probe (`e2e/screens.spec.ts`): lange Namen in Karten, Produkten, Archiv und Wunschliste, dazu eine Karte mit Verlauf.
export const E2E_SCREENS_EMAIL = 'bildschirme@example.test';
// Konto für den Monatsbericht (`e2e/monthly-report.spec.ts`): Bericht an, mit einem festen synthetischen Abmeldelink; der Monat 9999-12 gilt als
// erledigt, der Job schickt diesem Konto also nie etwas.
export const E2E_REPORT_EMAIL = 'monatsbericht@example.test';
export const E2E_REPORT_TOKEN = 'e2e-monthly-report-synthetic-token-00000001';
const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP'];

/**
 * Weitere Konten für E2E (Nachbesserung PR #38), sobald das erste besteht, Passwort aus TEST_PASSWORD: ein zweites,
 * 30 Tage zurückdatiert und mit fünf synthetischen Posten (nach der Bestätigungsregel berechtigt), und ein neues ohne
 * Posten (darf nicht bestätigen). Die Registrierung wird dafür nur kurz geöffnet und gleich wieder geschlossen. Ohne
 * Passwort oder wenn es die Konten gibt: nichts.
 */
export async function seedE2EAccounts(db: Db, opts: { games: string[]; password: string; today: string }): Promise<'waiting' | 'created' | 'done'> {
  if (runInTransaction(db, tx => e2eAccountByEmail(tx, E2E_SECOND_EMAIL)) || !opts.password) return 'done';
  const admin = runInTransaction(db, tx => e2eAdminAccount(tx));
  if (!admin) return 'waiting';
  const adminCtx = { userId: admin.id, role: admin.role };
  await setRegistrationOpen(adminCtx, true);
  try {
    await signUpServer({ email: E2E_SECOND_EMAIL, password: opts.password, name: 'Zweitkonto', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_NEW_EMAIL, password: opts.password, name: 'Neues Konto', country: 'DE', locale: 'de' });
    for (const [n, email] of E2E_CATALOG_EMAILS.entries()) await signUpServer({ email, password: opts.password, name: `Katalog ${n ? 'B' : 'A'}`, country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_CURRENCY_EMAIL, password: opts.password, name: 'Währung', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_OPEN_EMAIL, password: opts.password, name: 'Öffnen', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_PENDING_EMAIL, password: opts.password, name: 'Zu klären', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_SALE_EMAIL, password: opts.password, name: 'Verkaufen', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_WISH_EMAIL, password: opts.password, name: 'Wunsch', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_PRIVACY_EMAIL, password: opts.password, name: 'Privat', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_REVIEW_EMAIL, password: opts.password, name: 'Rückblick', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_ORDERED_EMAIL, password: opts.password, name: 'Bestellt', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_CSV_EMAIL, password: opts.password, name: 'CSV', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_RULES_EMAIL, password: opts.password, name: 'Abschlag', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_GRADING_EMAIL, password: opts.password, name: 'Grading', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_ALERTS_EMAIL, password: opts.password, name: 'Hinweise', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_TARGET_EMAIL, password: opts.password, name: 'Zielpreis', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_SCREENS_EMAIL, password: opts.password, name: 'Bildschirme', country: 'DE', locale: 'de' });
    await signUpServer({ email: E2E_REPORT_EMAIL, password: opts.password, name: 'Monatsbericht', country: 'DE', locale: 'de' });
  }
  finally { await setRegistrationOpen(adminCtx, false); }
  runInTransaction(db, tx => confirmE2EAccounts(tx));
  const pending = runInTransaction(db, tx => e2eAccountByEmail(tx, E2E_PENDING_EMAIL))!;
  if (opts.games.includes('demo-game')) await seedE2EPending({ userId: pending.id, role: pending.role, db });
  const review = runInTransaction(db, tx => e2eAccountByEmail(tx, E2E_REVIEW_EMAIL))!;
  if (opts.games.includes('demo-game')) runInTransaction(db, tx => seedE2EReviewSnapshots(tx, review.id, 'demo-game', opts.today));
  const report = runInTransaction(db, tx => e2eAccountByEmail(tx, E2E_REPORT_EMAIL))!;
  const reportCtx = { userId: report.id, role: report.role, db };
  await saveMonthlyReport(reportCtx, { on: true }, { mail: true });
  collectionTransaction(reportCtx, scoped => claimMonthlyReport(scoped, '9999-12', createHash('sha256').update(E2E_REPORT_TOKEN).digest('hex'), new Date().toISOString()));
  const second = runInTransaction(db, tx => e2eAccountByEmail(tx, E2E_SECOND_EMAIL))!;
  runInTransaction(db, tx => backdateE2EAccount(tx, second.id, new Date(Date.now() - 30 * 86400000)));
  const item = runInTransaction(db, tx => e2eCard(tx, opts.games));
  const language = item?.languages?.[0] ?? gameModules().find(g => g.manifest.id === item?.gameId)?.manifest.languages[0];
  if (item && language) for (const condition of CONDITIONS) await addEntry({ userId: second.id, role: second.role, db }, { itemId: item.id, quantity: 1, language, variant: item.variants[0] ?? null, condition });
  // Abschlag (Spec Abschlag §5): eine Karte im Zustand EX mit Marktwert; EX hat bei der Vorbelegung 85 %.
  const rules = runInTransaction(db, tx => e2eAccountByEmail(tx, E2E_RULES_EMAIL))!;
  if (item && language) {
    await addEntry({ userId: rules.id, role: rules.role, db }, { itemId: item.id, quantity: 1, language, variant: item.variants[0] ?? null, condition: 'EX' });
    runInTransaction(db, tx => backdateE2EOwnership(tx, rules.id, '2020-01-01T00:00:00.000Z'));
    const alerts = runInTransaction(db, tx => e2eAccountByEmail(tx, E2E_ALERTS_EMAIL))!;
    await addEntry({ userId: alerts.id, role: alerts.role, db }, { itemId: item.id, quantity: 1, language, variant: item.variants[0] ?? null, condition: 'NM' });
    runInTransaction(db, tx => backdateE2EOwnership(tx, alerts.id, '2020-01-01T00:00:00.000Z'));
    const screens = runInTransaction(db, tx => e2eAccountByEmail(tx, E2E_SCREENS_EMAIL))!;
    await seedE2EScreens(db, { userId: screens.id, role: screens.role, db }, { itemId: item.id, language, variant: item.variants[0] ?? null });
  }
  return 'created';
}

/**
 * Lange Namen für die Bildschirm-Probe: eine eigene Karte, ein eigenes Produkt (aktiv und verkauft) und das Katalog-Produkt mit langem Namen;
 * dazu eine Katalog-Karte mit Verlauf (Besitz vor dem ältesten Abruf) und zwei Wünsche.
 */
async function seedE2EScreens(db: Db, ctx: UserContext, card: { itemId: string; language: string; variant: string | null }): Promise<void> {
  const entry = { itemId: null, quantity: 1, language: 'en', variant: null, purchaseMinor: 1250, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04', folderRef: null, note: '' };
  await importPlan(ctx, { folders: [], ownProducts: [
    { ref: 'card', gameId: 'demo-game', kind: 'card', name: 'Überraschungsbeutel-Sonderedition mit besonders langem Kartennamen', category: null, languages: ['en'], variants: ['plain'] },
    { ref: 'box', gameId: 'demo-game', kind: 'sealed', name: 'Überraschungsbeutel-Sonderedition Eigenes Sammlerprodukt mit Hülle', category: 'booster', languages: ['en'], variants: [] },
  ], entries: [
    { ...entry, ownProductRef: 'card', variant: 'plain', condition: 'NM' }, { ...entry, ownProductRef: 'box', condition: 'sealed' },
    { ...entry, ownProductRef: 'box', condition: 'sealed', status: 'sold', statusAt: '2026-01-02' },
  ] }, { marker: 'e2e-screens' });
  await addEntry(ctx, { itemId: card.itemId, quantity: 1, language: card.language, variant: card.variant, condition: 'NM' });
  runInTransaction(db, tx => backdateE2EOwnership(tx, ctx.userId, '2020-01-01T00:00:00.000Z'));
  for (const name of ['Sample Card 1', E2E_LONG_PRODUCT]) {
    const item = runInTransaction(db, tx => e2eItemByName(tx, name));
    if (item) await addWish(ctx, { itemId: item.id, note: 'Für die Sammlung' });
  }
  // Zustände für die Handy-Probe: gegradet, bestellt, Zielpreis, Hinweise an.
  const graded = runInTransaction(db, tx => e2eItemByName(tx, 'Sample Card 2'));
  if (graded) await addEntry(ctx, { itemId: graded.id, quantity: 1, language: 'en', variant: 'plain', condition: 'NM', gradeCompany: 'PSA', gradeLabel: '10', gradeCert: '12345678' });
  const ordered = runInTransaction(db, tx => e2eItemByName(tx, 'Sample Card 3'));
  if (ordered) await addEntry(ctx, { itemId: ordered.id, quantity: 2, language: 'en', variant: 'plain', condition: 'NM', purchaseMinor: 349, purchaseCurrency: 'EUR', purchaseDate: '2026-03-10' }, { ordered: true });
  const wish = runInTransaction(db, tx => e2eItemByName(tx, 'Sample Card 1'));
  if (wish) { const row = await addWish(ctx, { itemId: wish.id }); await updateWish(ctx, row.wish.id, { variant: null, language: null, note: 'Für die Sammlung', targetMinor: 999, targetCurrency: 'EUR' }); }
  await savePriceAlertSettings(ctx, { on: true, percent: 5, minMinor: 1 });
}

/**
 * Synthetischer Import ins Konto „Zu klären“: eine Karte zum Zuordnen (Probekarte 7), eine zum Verwerfen, ein zurückgehaltenes Produkt und
 * eine Bestellzeile (Probekarte 12).
 */
async function seedE2EPending(ctx: UserContext): Promise<void> {
  const row = (name: string, reason: string, number: string): ImportPending => ({ reason, kind: 'card', gameId: 'demo-game', name, setName: 'Probeset', number,
    category: null, variant: 'plain', language: 'en', condition: 'NM', quantity: 2, purchaseMinor: 150, purchaseCurrency: 'EUR', purchaseDate: '2025-03-04',
    folderRef: null, note: '' });
  await importPlan(ctx, { folders: [], ownProducts: [{ ref: 'held', gameId: 'demo-game', kind: 'sealed', name: 'Synthetic Held Box', category: 'booster', languages: ['en'], variants: [] }],
    entries: [{ itemId: null, ownProductRef: 'held', quantity: 1, language: 'en', variant: null, condition: 'sealed', purchaseMinor: null, purchaseCurrency: 'EUR',
      purchaseDate: null, folderRef: null, note: '' }],
    pending: [row('Probekarte 7', 'unmatched-not-found', '7/60'), row('Synthetic Lost Card', 'unmatched-no-id', '99')] }, { marker: 'e2e-pending' });
  // Eine erfundene Bestellung (Spec Bestellungen §4): Zeile mit Grund `order`, Kaufdatum, Preis und Notiz.
  await importPendingOrders(ctx, parsePendingFile({ format: PENDING_FILE_FORMAT, version: 1, lines: [{ key: `e2e-order-${1}`, kind: 'card', gameId: 'demo-game',
    name: 'Probekarte 12', setName: 'Probeset', number: '12', language: 'de', quantity: 1, purchaseMinor: 349, purchaseCurrency: 'EUR', purchaseDate: '2026-03-10',
    shop: 'Probeshop', orderNumber: 'P-1', position: 1, note: 'Versand anteilig nicht enthalten' }] }));
}

/**
 * Wartet im Hintergrund auf das erste Konto (Erststart im E2E-Lauf) und legt dann die weiteren Konten an; ein Versuch zur
 * Zeit. Den Export (A4) spielt das Setup selbst über die Einstellungen ein (POST /api/restore, M5c1).
 */
export function watchE2EAccounts(runtime: Runtime): void {
  const attempt = async () => {
    try {
      const state = await seedE2EAccounts(runtime.db, { today: calendarDay(new Date(), runtime.config.timezone), games: (process.env.E2E_SEED_GAMES ?? '').split(',').filter(Boolean), password: process.env.TEST_PASSWORD ?? '' });
      if (state === 'waiting') { setTimeout(attempt, 250).unref(); return; }
      console.warn(`Packbinder: E2E-Konten ${state === 'created' ? 'angelegt' : 'vorhanden oder ohne Passwort'}`);
      setTimeout(backdate, 250).unref();
    } catch (error) { console.warn(`Packbinder: E2E-Konten: ${error instanceof Error ? error.message : 'Fehler'}`); }
  };
  // Danach: sobald das Setup den Testexport eingespielt hat, Besitz ab der Anlage in den Testdaten (backdateE2ERestoredOwnership).
  const backdate = () => {
    try {
      const done = runInTransaction(runtime.db, tx => { const admin = e2eAdminAccount(tx); return !!admin && backdateE2ERestoredOwnership(tx, admin.id); });
      if (!done) { setTimeout(backdate, 250).unref(); return; }
      console.warn('Packbinder: E2E-Besitzbeginn auf die Testdaten gesetzt');
      setTimeout(reseed, 250).unref();
    } catch (error) { console.warn(`Packbinder: E2E-Besitzbeginn: ${error instanceof Error ? error.message : 'Fehler'}`); }
  };
  // Der Preisabruf der Ersteinrichtung vermerkt heute für ausgeschaltete Quellen (TCGCSV) „aus“; danach den synthetischen Tag einmal neu
  // setzen, damit ein Test, der TCGCSV einschaltet, USD-Werte sieht (Plan Preise T4.7a). Eingeschaltete Quellen bleiben unberührt.
  const reseed = async () => {
    try {
      const status = setupStatus(runtime.db);
      if (!status.completedAt || bootstrapOpen(runtime.db)) { setTimeout(reseed, 250).unref(); return; }
      const games = (process.env.E2E_SEED_GAMES ?? '').split(',').filter(Boolean);
      const today = calendarDay(new Date(), runtime.config.timezone);
      await runE2EPricesInWorker(games, today, new AbortController().signal);
      console.warn('Packbinder: E2E-Preise nach der Ersteinrichtung neu gesetzt');
    } catch (error) { console.warn(`Packbinder: E2E-Preise: ${error instanceof Error ? error.message : 'Fehler'}`); }
  };
  setTimeout(attempt, 250).unref();
}

/** Mailversand im E2E-Lauf: nimmt jede Mail an und verschickt nichts (kein Abruf nach außen). */
export const e2eMailFetch: typeof fetch = async (_url, init) => {
  // Gemeinsamer Loopback-Testserver in global-setup; beim Vorbereiten der Konten läuft er noch nicht.
  const server = process.env.PACKBINDER_TEST_IMAGE_URL;
  if (server) await fetch(new URL('mail', server), { method: 'POST', headers: { 'content-type': 'application/json' }, body: String(init?.body ?? '{}') }).catch(() => {});
  console.warn('Packbinder: E2E-Mail angenommen, nicht versendet');
  return new Response(JSON.stringify({ id: 'e2e' }), { status: 200, headers: { 'content-type': 'application/json' } });
};
