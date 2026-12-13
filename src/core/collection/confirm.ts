import { and, asc, count, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { UserContext } from '../auth/types';
import { assertAdmin } from '../auth/admin';
import { catalogCandidate, catalogItem } from '../db/schema/catalog';
import type { Db } from '../db/client';
import { runInTransaction } from '../db/tx';
import { approveCandidateTx } from '../catalog/admin';
import { resolveCatalogIdSync } from '../catalog/ids';
import { resolveSet } from '../catalog/apply';
import { catalogRecordSchema, type CatalogRecord } from '../catalog/records';
import { numberKey } from '../catalog/ids';
import { promoteOwnProduct, type PromoteOutcome } from '../catalog/promote';
import { confirmationSettings } from '../settings';
import { activeConfirmationCounts, confirmedProductsPage, ownProductForPromotion, rejectOwnProductTx, revokeSubject, unclassifiedProductsPage, unconfirmedProductCount, unconfirmedProducts } from '../userdata/instance/collection';
import { collectionTransaction } from './commands';
import { collectionConfig, fail, gameManifest } from './rules';
import { activeConfirmation, confirmationAccount, recordConfirmation, reviewGameIds } from './repo/products';
import { getRuntime } from '../runtime';
import { takeRate } from './repo/store';
import { acceptRelease, openReleaseCount, openReleases, releaseById, replacementReleases, rejectRelease } from '../userdata/instance/photo-release';
import { sweepSharedPhotos } from '../images/shared';
import { readImage } from '../images/store';
import { revertCorrection } from '../catalog/corrections';
import { acceptProposal, closeItemProposals, correctionsPage, discardProposal, openCorrectionCount, openCorrections, proposalById, siblingProposals } from '../userdata/instance/corrections';
import { revokeOwnConfirmations } from './repo/corrections';
type Subject = { kind: 'own_product' | 'candidate'; id: string };
function eligible(ctx: UserContext): boolean {
  const settings = confirmationSettings(ctx.db!); const account = confirmationAccount(ctx);
  return !!account.createdAt && Date.now() - account.createdAt.getTime() >= settings.confirmMinAgeDays * 86400000 && account.entries >= settings.confirmMinEntries;
}
// Der Admin bestätigt allein, auch eigene Produkte, ohne Mindestalter und Mindestposten (Entscheid Oliver 22.10.2026).
// Die Rolle zählt nur, wenn sie in der Datenbank steht (assertAdmin), nicht schon im Sitzungskontext.
function assertMayConfirm(ctx: UserContext): void { if (ctx.role === 'admin') assertAdmin(ctx.db!, ctx); else if (!eligible(ctx)) fail('NOT_ELIGIBLE'); }
export type ReviewState = { eligible: boolean; admin: boolean; open: number; entries: number; minEntries: number; minAgeDays: number; daysLeft: number };
/**
 * Stand des Kontos für den Menüpunkt Prüfen (Entscheid Oliver 23.10.2026): darf es mitprüfen, wie viele Einträge warten in
 * seinen Spielen, und sonst sein eigener Fortschritt zur Regel. Nicht Berechtigte erfahren keine Zahl offener Einträge.
 * Nur lesend und ohne Schreibsperre, weil das Layout es bei jeder Seite fragt.
 */
export async function reviewState(ctx: UserContext): Promise<ReviewState> {
  const db = ctx.db ?? getRuntime().db; const scoped = { ...ctx, db };
  const settings = confirmationSettings(db); const account = confirmationAccount(scoped);
  const age = account.createdAt ? Date.now() - account.createdAt.getTime() : 0;
  const daysLeft = account.createdAt ? Math.max(0, Math.ceil((settings.confirmMinAgeDays * 86400000 - age) / 86400000)) : settings.confirmMinAgeDays;
  let admin = false;
  if (ctx.role === 'admin') { try { assertAdmin(db, ctx); admin = true; } catch { admin = false; } }
  const eligible = admin || (!!account.createdAt && daysLeft === 0 && account.entries >= settings.confirmMinEntries);
  let open = 0;
  if (eligible) {
    const games = reviewGameIds(scoped);
    if (games.length) open = unconfirmedProductCount(db, admin ? null : ctx.userId, games) + openReleaseCount(db, ctx.userId, games) + openCorrectionCount(db, admin ? null : ctx.userId, games)
      + db.select({ n: count() }).from(catalogCandidate).where(and(eq(catalogCandidate.status, 'open'), inArray(catalogCandidate.gameId, games))).get()!.n;
  }
  return { eligible, admin, open, entries: account.entries, minEntries: settings.confirmMinEntries, minAgeDays: settings.confirmMinAgeDays, daysLeft };
}
export async function confirm(ctx: UserContext, subject: Subject): Promise<{ outcome: 'promoted' | 'merged' | 'needs-admin' | 'recorded' }> {
  return collectionTransaction(ctx, scoped => {
    assertMayConfirm(scoped); const tx = scoped.db!;
    const product = subject.kind === 'own_product' ? ownProductForPromotion(tx, subject.id) : undefined;
    const candidate = subject.kind === 'candidate' ? tx.select().from(catalogCandidate).where(eq(catalogCandidate.id, subject.id)).get() : undefined;
    // Ein zurückgehaltenes Produkt gibt es für die Prüfung nicht, auch nicht für den Admin (Spec Umzug §2.2).
    if (!product && !candidate || product?.reviewHeldAt) fail('NOT_FOUND');
    if (product?.userId === scoped.userId && scoped.role !== 'admin') fail('NOT_ELIGIBLE');
    // Nur in eigenen, eingeschalteten Spielen (Entscheid Oliver 23.10.2026); der Admin bestätigt weiter allein in jedem Spiel.
    if (scoped.role !== 'admin' && !reviewGameIds(scoped).includes((product ?? candidate)!.gameId)) fail('NOT_ELIGIBLE');
    if (!activeConfirmation(scoped, subject)) { takeRate(scoped, 'confirm', collectionConfig().confirmLimitPerHour); recordConfirmation(scoped, subject); }
    if (product && scoped.role !== 'admin' && (activeConfirmationCounts(tx, 'own_product', [product.id]).get(product.id) ?? 0) < 2) return { outcome: 'recorded' };
    // Ein vom Admin abgelehntes Produkt bleibt privat; eine Bestätigung wird nur festgehalten.
    if (product) return { outcome: product.state === 'private' && !product.rejectedAt ? promoteOwnProduct(tx, product.id).outcome : 'recorded' };
    if (candidate!.status !== 'open') return { outcome: 'recorded' };
    try { runInTransaction(tx, inner => approveCandidateTx(inner, subject.id)); return { outcome: 'promoted' }; }
    catch (error) {
      const code = (error as { body?: { code?: string } }).body?.code;
      if (code === 'BAD_REQUEST' || code === 'CONFLICT') return { outcome: 'needs-admin' };
      throw error;
    }
  });
}
/**
 * Korrekturvorschlag bestätigen (Spec Katalog korrigieren §3.2): dieselben Regeln wie bei eigenen Produkten. Zwei andere berechtigte Konten oder
 * der Admin allein, auch für den eigenen Vorschlag. Eine Bestätigung zählt für genau einen der Vorschläge desselben Feldes.
 */
export async function confirmCorrection(ctx: UserContext, id: string): Promise<{ outcome: 'needs-admin' | 'recorded' | 'corrected' }> {
  return collectionTransaction(ctx, scoped => {
    assertMayConfirm(scoped); const tx = scoped.db!;
    const proposal = typeof id === 'string' ? proposalById(tx, id) : undefined;
    if (!proposal || proposal.itemStatus !== 'active') fail('NOT_FOUND');
    if (proposal.userId === scoped.userId && scoped.role !== 'admin') fail('NOT_ELIGIBLE');
    if (scoped.role !== 'admin' && !reviewGameIds(scoped).includes(proposal.gameId)) fail('NOT_ELIGIBLE');
    if (proposal.needsAdminAt) return { outcome: 'needs-admin' as const };
    const subject = { kind: 'correction' as const, id: proposal.id };
    if (!activeConfirmation(scoped, subject)) {
      takeRate(scoped, 'confirm', collectionConfig().confirmLimitPerHour);
      revokeOwnConfirmations(scoped, siblingProposals(tx, proposal)); recordConfirmation(scoped, subject);
    }
    if (scoped.role !== 'admin' && (activeConfirmationCounts(tx, 'correction', [proposal.id]).get(proposal.id) ?? 0) < 2) return { outcome: 'recorded' as const };
    return { outcome: acceptProposal(tx, proposal, new Date().toISOString()) };
  });
}
/** Offene Korrekturvorschläge für den Reiter Prüfen in den eigenen Spielen, ohne Konto; der Admin sieht auch eigene. */
export async function listCorrectionProposals(ctx: UserContext) {
  return collectionTransaction(ctx, scoped => {
    assertMayConfirm(scoped);
    return openCorrections(scoped.db!, scoped.role === 'admin' ? null : scoped.userId, reviewGameIds(scoped), false);
  });
}
/** Verwaltung → Prüfen: alle offenen Vorschläge, auch die mit belegter Nummer, die nur der Admin verwerfen kann. */
export async function adminCorrectionProposals(admin: UserContext) {
  return collectionTransaction(admin, scoped => { assertAdmin(scoped.db!, scoped); return openCorrections(scoped.db!, null, null, true); });
}
export async function rejectCorrectionProposal(admin: UserContext, id: string): Promise<void> {
  collectionTransaction(admin, scoped => { assertAdmin(scoped.db!, scoped); if (typeof id !== 'string' || !discardProposal(scoped.db!, id)) fail('NOT_FOUND'); });
}
/** Liste „Bestätigt“: Korrekturen mit Quellwert, ohne Urheber (es gibt keinen). */
export async function listCatalogCorrections(admin: UserContext, opts: { page?: number } = {}) {
  return collectionTransaction(admin, scoped => {
    const tx = scoped.db!; assertAdmin(tx, scoped);
    const total = correctionsPage(tx, 0, 0).total; const { page, pages, offset } = pageOf(opts, total);
    return { total, page, pages, rows: correctionsPage(tx, ADMIN_PAGE_SIZE, offset).rows };
  });
}
/** Admin nimmt eine Korrektur zurück (Spec §3.3): `NUMBER_TAKEN` und `VARIANT_IN_USE` lassen sie stehen. */
export async function revertCatalogCorrection(admin: UserContext, itemId: string, field: string): Promise<void> {
  collectionTransaction(admin, scoped => { assertAdmin(scoped.db!, scoped); if (typeof itemId !== 'string' || typeof field !== 'string') fail('NOT_FOUND'); revertCorrection(scoped.db!, itemId, field); });
}
export async function approveOwnProduct(admin: UserContext, id: string): Promise<PromoteOutcome> {
  return collectionTransaction(admin, scoped => { assertAdmin(scoped.db!, scoped); const own = ownProductForPromotion(scoped.db!, id); if (!own || own.reviewHeldAt) fail('NOT_FOUND'); return promoteOwnProduct(scoped.db!, id); });
}
export async function revokeConfirmation(admin: UserContext, subject: Subject): Promise<void> {
  collectionTransaction(admin, scoped => { assertAdmin(scoped.db!, scoped); revokeSubject(scoped.db!, subject); });
}
export async function retireItem(admin: UserContext, itemId: string): Promise<void> {
  collectionTransaction(admin, scoped => {
    assertAdmin(scoped.db!, scoped);
    const resolved = resolveCatalogIdSync(scoped.db!, itemId); if (!resolved) fail('NOT_FOUND');
    if (!scoped.db!.update(catalogItem).set({ status: 'retired', updatedAt: new Date().toISOString() }).where(eq(catalogItem.id, resolved)).returning().get()) fail('NOT_FOUND');
    // Korrekturen bleiben, offene Vorschläge werden geschlossen (Spec Katalog korrigieren §4).
    closeItemProposals(scoped.db!, resolved);
  });
}
export async function listUnconfirmed(ctx: UserContext) {
  return collectionTransaction(ctx, scoped => {
    assertMayConfirm(scoped);
    // Auch der Admin sieht hier nur seine Spiele; ungefiltert ist die Liste „noch nicht eingeordnet“ (listUnclassified).
    const games = reviewGameIds(scoped);
    if (!games.length) return [];
    const candidates = scoped.db!.select().from(catalogCandidate).where(and(eq(catalogCandidate.status, 'open'), inArray(catalogCandidate.gameId, games))).all().map(row => {
      const parsed = catalogRecordSchema.safeParse(row.record);
      const record = parsed.success && (parsed.data.type === 'card' || parsed.data.type === 'sealed') ? parsed.data : null;
      const category = record?.type === 'sealed' ? gameManifest(row.gameId).sealedCategories.map[record.category.value] ?? null : null;
      return { id: row.id, subjectKind: 'candidate' as const, kind: row.kind, gameId: row.gameId, name: record?.nameEn ?? '',
        setId: record?.setKey ? resolveSet(scoped.db!, row.gameId, record.setKey) : null, category,
        number: record?.type === 'card' ? record.number : null, releaseDate: record?.type === 'sealed' ? record.releaseDate ?? null : null, createdAt: row.createdAt };
    });
    return [...unconfirmedProducts(scoped.db!, scoped.role === 'admin' ? null : scoped.userId, games).map(row => ({ ...row, subjectKind: 'own_product' as const })), ...candidates];
  });
}

// Admin-Listen (Plan M5 C2): „noch nicht eingeordnet“ und „bestätigt“, ohne Eigentümer und ohne Rohdatensätze der Quellen.
type CandidateTrait = 'set' | 'number' | 'variants' | 'key' | 'category';
function candidateView(tx: Db, row: typeof catalogCandidate.$inferSelect) {
  const parsed = catalogRecordSchema.safeParse(row.record);
  const record: CatalogRecord | null = parsed.success ? parsed.data : null;
  const manifest = gameManifest(row.gameId); const missing: CandidateTrait[] = [];
  if (record?.type === 'card') {
    if (!resolveSet(tx, row.gameId, record.setKey)) missing.push('set');
    if (!numberKey(record.number)) missing.push('number');
    if (!record.variants.length || record.variants.some(v => !manifest.variants.some(known => known.id === v))) missing.push('variants');
    if (!record.sourceKeys.some(k => k.source === manifest.primarySource)) missing.push('key');
  }
  const category = record?.type === 'sealed' ? manifest.sealedCategories.map[record.category.value] ?? null : null;
  if (record?.type === 'sealed' && !category) missing.push('category');
  return { id: row.id, kind: row.kind, gameId: row.gameId, name: record && 'nameEn' in record ? record.nameEn : '',
    setId: record?.type === 'card' ? resolveSet(tx, row.gameId, record.setKey) : null, number: record?.type === 'card' ? record.number : null,
    variants: record?.type === 'card' ? record.variants : [], category, missing, createdAt: row.createdAt };
}
/** Seiten der Admin-Listen (Nachbesserung PR #40): 50 je Seite, erst eigene Produkte, dann Kandidaten; alles in SQL. */
export const ADMIN_PAGE_SIZE = 50;
function pageOf(opts: { page?: number }, total: number) {
  const pages = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
  const page = Number.isSafeInteger(opts.page) && opts.page! >= 1 ? opts.page! : 1;
  return { page, pages, offset: (page - 1) * ADMIN_PAGE_SIZE };
}
/** Teilt eine Seite auf zwei nacheinander gelesene Quellen auf (erst `first`, dann `second`). */
function split(offset: number, firstTotal: number) {
  const firstLimit = Math.min(Math.max(firstTotal - offset, 0), ADMIN_PAGE_SIZE);
  return { firstOffset: offset, firstLimit, secondOffset: Math.max(offset - firstTotal, 0), secondLimit: ADMIN_PAGE_SIZE - firstLimit };
}
export async function listUnclassified(admin: UserContext, opts: { page?: number } = {}) {
  return collectionTransaction(admin, scoped => {
    const tx = scoped.db!; assertAdmin(tx, scoped);
    const open = eq(catalogCandidate.status, 'open');
    const ownTotal = unclassifiedProductsPage(tx, 0, 0).total;
    const candidateTotal = tx.select({ n: count() }).from(catalogCandidate).where(open).get()!.n;
    const { page, pages, offset } = pageOf(opts, ownTotal + candidateTotal);
    const window = split(offset, ownTotal);
    const products = unclassifiedProductsPage(tx, window.firstLimit, window.firstOffset).rows;
    const candidates = window.secondLimit > 0 ? tx.select().from(catalogCandidate).where(open).orderBy(asc(catalogCandidate.createdAt), asc(catalogCandidate.id))
      .limit(window.secondLimit).offset(window.secondOffset).all().map(row => candidateView(tx, row)) : [];
    const candidateCounts = activeConfirmationCounts(tx, 'candidate', candidates.map(c => c.id));
    const productCounts = activeConfirmationCounts(tx, 'own_product', products.map(p => p.id));
    return { total: ownTotal + candidateTotal, page, pages,
      ownProducts: products.map(p => ({ ...p, confirmations: productCounts.get(p.id) ?? 0 })),
      candidates: candidates.map(c => ({ ...c, confirmations: candidateCounts.get(c.id) ?? 0 })) };
  });
}
/** Lehnt ein eigenes Produkt ab: es bleibt privat beim Eigentümer und verlässt alle Prüflisten. */
export async function rejectOwnProduct(admin: UserContext, id: string): Promise<void> {
  collectionTransaction(admin, scoped => { assertAdmin(scoped.db!, scoped); if (!rejectOwnProductTx(scoped.db!, id)) fail('NOT_FOUND'); });
}
export async function listConfirmed(admin: UserContext, opts: { page?: number } = {}) {
  return collectionTransaction(admin, scoped => {
    const tx = scoped.db!; assertAdmin(tx, scoped);
    const approved = and(eq(catalogCandidate.status, 'approved'), isNotNull(catalogCandidate.itemId));
    const ownTotal = confirmedProductsPage(tx, 0, 0).total;
    const candidateTotal = tx.select({ n: count() }).from(catalogCandidate).innerJoin(catalogItem, eq(catalogItem.id, catalogCandidate.itemId)).where(approved).get()!.n;
    const { page, pages, offset } = pageOf(opts, ownTotal + candidateTotal);
    const window = split(offset, ownTotal);
    const products = confirmedProductsPage(tx, window.firstLimit, window.firstOffset).rows;
    const candidates = window.secondLimit > 0 ? tx.select({ row: catalogCandidate, itemStatus: catalogItem.status }).from(catalogCandidate)
      .innerJoin(catalogItem, eq(catalogItem.id, catalogCandidate.itemId)).where(approved)
      .orderBy(desc(catalogCandidate.createdAt), asc(catalogCandidate.id)).limit(window.secondLimit).offset(window.secondOffset).all() : [];
    const productCounts = activeConfirmationCounts(tx, 'own_product', products.map(p => p.id));
    const candidateCounts = activeConfirmationCounts(tx, 'candidate', candidates.map(c => c.row.id));
    return { total: ownTotal + candidateTotal, page, pages, rows: [
      ...products.map(p => ({ subjectKind: 'own_product' as const, ...p, confirmations: productCounts.get(p.id) ?? 0 })),
      ...candidates.map(({ row, itemStatus }) => {
        const view = candidateView(tx, row);
        return { subjectKind: 'candidate' as const, id: row.id, kind: row.kind, gameId: row.gameId, name: view.name, category: view.category,
          setId: view.setId, number: view.number, state: 'public' as const, itemId: row.itemId!, itemStatus, createdAt: row.createdAt,
          confirmations: candidateCounts.get(row.id) ?? 0 };
      }),
    ] };
  });
}

/**
 * Fotofreigabe bestätigen (Spec Bilder B1d (1)): dieselbe Regel wie beim Prüfen, aber nie durch das Konto des Antrags, auch nicht
 * durch einen Admin. Vorhandene Katalogfotos erfordern die ausdrückliche Admin-Entscheidung in der Verwaltung.
 */
export async function confirmPhotoRelease(ctx: UserContext, releaseId: string): Promise<{ outcome: 'shared' | 'needs-admin' }> {
  const outcome = collectionTransaction(ctx, scoped => {
    assertMayConfirm(scoped); const tx = scoped.db!;
    const release = releaseById(tx, releaseId); if (!release) fail('NOT_FOUND');
    if (release.userId === scoped.userId) fail('NOT_ELIGIBLE');
    if (scoped.role !== 'admin' && !reviewGameIds(scoped).includes(release.gameId)) fail('NOT_ELIGIBLE');
    if (release.shared) return 'needs-admin' as const;
    takeRate(scoped, 'confirm', collectionConfig().confirmLimitPerHour);
    acceptRelease(tx, release, new Date().toISOString());
    return 'shared' as const;
  });
  await sweepSharedPhotos();
  return { outcome };
}
/** Foto eines Antrags für Prüfende (und das Konto selbst); Prüfende nur in ihren Spielen. */
export async function releasePhotoFile(ctx: UserContext, releaseId: string): Promise<{ bytes: Buffer; etag: string } | null> {
  const release = collectionTransaction(ctx, scoped => {
    const row = releaseById(scoped.db!, releaseId); if (!row) return null;
    if (row.userId === scoped.userId) return row;
    try { assertMayConfirm(scoped); } catch { return null; }
    return scoped.role === 'admin' || reviewGameIds(scoped).includes(row.gameId) ? row : null;
  });
  if (!release) return null;
  const bytes = await readImage(getRuntime().config.dataDir, release.file);
  return bytes ? { bytes, etag: `"${release.hash}"` } : null;
}
/** Offene Anträge für den Reiter Prüfen, ohne Konto (der Admin sieht alle fremden in seinen Spielen). */
export async function listPhotoReleases(ctx: UserContext) {
  return collectionTransaction(ctx, scoped => { assertMayConfirm(scoped); return openReleases(scoped.db!, scoped.userId, reviewGameIds(scoped)); });
}

/** Vorhandene Katalogfotos ersetzt nur eine ausdrücklich bestätigte Admin-Action. */
export async function photoReplacements(admin: UserContext) {
  return collectionTransaction(admin, scoped => { assertAdmin(scoped.db!, scoped); return replacementReleases(scoped.db!); });
}
export async function decidePhotoReplacement(admin: UserContext, id: string, accept: boolean): Promise<void> {
  collectionTransaction(admin, scoped => {
    const tx = scoped.db!; assertAdmin(tx, scoped);
    if (typeof accept !== 'boolean') fail('BAD_REQUEST');
    const release = releaseById(tx, id); if (!release?.shared) fail('NOT_FOUND');
    if (accept) {
      if (release.userId === scoped.userId) fail('NOT_ELIGIBLE');
      acceptRelease(tx, release, new Date().toISOString());
    } else rejectRelease(tx, id);
  });
  await sweepSharedPhotos();
}
