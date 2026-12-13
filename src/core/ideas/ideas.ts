import { IDEA_TOPICS, type IdeaTopic } from './topics';
import { eq } from 'drizzle-orm';
import { assertAdmin } from '../auth/admin';
import type { UserContext } from '../auth/types';
import { fail } from '../collection/rules';
import type { Db } from '../db/client';
import { instanceMeta } from '../db/schema/meta';
import { runInTransaction } from '../db/tx';
import type { IdeasSection } from '../exchange/format';
import { getRuntime } from '../runtime';
import * as instance from '../userdata/instance/ideas';
import { upgradeIdeaSeed, EXTRA_IDEAS } from './seed-upgrade';
import { SEED_IDEAS } from './seed';
import * as repo from './repo/ideas';

// Ideen und Abstimmung im Kern (Spec Umzug §4, Plan I1). Angemeldete Konten stimmen (eine Stimme je Idee, zurücknehmbar) und
// schlagen vor (höchstens 5 in 24 Stunden); sichtbar wird ein Vorschlag erst nach der Freigabe durch einen Admin. Andere
// Konten sehen nur Zahlen, nie wer gestimmt oder vorgeschlagen hat. Schnittstelle für Seite und Verwaltung:
// docs/architektur/ideen.md.

export const IDEA_STATUSES = ['open', 'planned', 'done'] as const;
export type IdeaStatus = typeof IDEA_STATUSES[number];
export type IdeaLocale = 'de' | 'en';
export const IDEA_TITLE_MAX = 80;
export const IDEA_BODY_MAX = 500;
export const IDEA_PROPOSALS_PER_DAY = 5;
export const SEED_IDEA_COUNT = SEED_IDEAS.length + EXTRA_IDEAS.length;
const DAY_MS = 86_400_000;
const ENABLED_KEY = 'ideas:enabled';
// Marker für den angelegten Startbestand (Plan Umzug I3): bleibt auch bei Aus/Ein bestehen.
const SEEDED_KEY = 'ideas:seeded';

export function validIdeaTopics(input: unknown): IdeaTopic[] {
  if (!Array.isArray(input) || input.length > 32 || input.some(t => !IDEA_TOPICS.includes(t))) fail('BAD_REQUEST');
  return [...new Set(input)] as IdeaTopic[];
}

/** Text je Sprache; `null` heißt: die Idee hat diese Sprache nicht (die Oberfläche zeigt dann die andere). */
export type IdeaText = { de: string | null; en: string | null };
export type IdeaView = { id: string; title: IdeaText; body: IdeaText; status: IdeaStatus; topics: IdeaTopic[]; votes: number; voted: boolean; mine: boolean; createdAt: string };
export type VoteResult = { votes: number; voted: boolean };
export type OwnProposal = repo.OwnProposalRow;
export type ProposalView = instance.PendingProposal;
export type IdeaTextInput = { title: string; body: string };

const database = (ctx: UserContext) => ctx.db ?? getRuntime().db;
const userTx = <T>(ctx: UserContext, fn: (scoped: UserContext) => T extends PromiseLike<unknown> ? never : T): T =>
  runInTransaction(database(ctx), tx => fn({ ...ctx, db: tx }));
const adminTx = <T>(admin: UserContext, fn: (tx: Db) => T extends PromiseLike<unknown> ? never : T): T =>
  runInTransaction(database(admin), tx => { assertAdmin(tx, admin); return fn(tx); });

function isAdmin(tx: Db, ctx: UserContext): boolean {
  try { assertAdmin(tx, ctx); return true; } catch { return false; }
}
function requireEnabled(tx: Db): void {
  if (!ideasEnabled(tx)) fail('IDEAS_DISABLED');
}
/** Titel 1–80 und Text 0–500 Zeichen nach dem Trimmen. */
export function validIdeaText(input: { title: unknown; body: unknown }): IdeaTextInput {
  if (typeof input?.title !== 'string') fail('INVALID_TITLE');
  if (typeof input.body !== 'string') fail('INVALID_IDEA_TEXT');
  const title = input.title.trim(); const body = input.body.trim();
  if (!title || [...title].length > IDEA_TITLE_MAX) fail('INVALID_TITLE');
  if ([...body].length > IDEA_BODY_MAX) fail('INVALID_IDEA_TEXT');
  return { title, body };
}
const textOf = (row: instance.IdeaRow) => ({
  title: { de: row.titleDe, en: row.titleEn },
  body: { de: row.titleDe === null ? null : row.bodyDe ?? '', en: row.titleEn === null ? null : row.bodyEn ?? '' },
});
const voteResult = (tx: Db, ideaId: string, voted: boolean): VoteResult => ({ votes: instance.voteCounts(tx, [ideaId]).get(ideaId) ?? 0, voted });

/** Instanz-Schalter (Standard aus). */
export function ideasEnabled(db: Db = getRuntime().db): boolean {
  return db.select().from(instanceMeta).where(eq(instanceMeta.key, ENABLED_KEY)).get()?.value === 'true';
}
/**
 * Schaltet die Ideen an oder aus. Das erste Einschalten legt in derselben Transaktion den Startbestand als freigegebene
 * Ideen an (Plan Umzug I3); ein Marker in `instance_meta` macht das idempotent – zweites Einschalten, Aus/Ein und ein
 * Neustart legen nichts doppelt an.
 */
export async function setIdeasEnabled(admin: UserContext, enabled: boolean): Promise<void> {
  adminTx(admin, tx => {
    if (typeof enabled !== 'boolean') fail('BAD_REQUEST');
    tx.insert(instanceMeta).values({ key: ENABLED_KEY, value: String(enabled) }).onConflictDoUpdate({ target: instanceMeta.key, set: { value: String(enabled) } }).run();
    if (enabled && tx.select().from(instanceMeta).where(eq(instanceMeta.key, SEEDED_KEY)).get() === undefined) {
      tx.insert(instanceMeta).values({ key: SEEDED_KEY, value: '1' }).run();
      const now = new Date().toISOString();
      for (const seed of SEED_IDEAS) instance.insertIdea(tx, { ...seed, createdAt: now });
    }
    if (enabled) upgradeIdeaSeed(tx);
  });
}

/** Freigegebene Ideen, meiste Stimmen zuerst. Bei ausgeschaltetem Schalter nur für Admins (Verwaltung). */
export async function listIdeas(ctx: UserContext): Promise<IdeaView[]> {
  return userTx(ctx, scoped => {
    const tx = scoped.db!;
    if (!ideasEnabled(tx) && !isAdmin(tx, ctx)) fail('IDEAS_DISABLED');
    const counts = instance.voteCounts(tx); const voted = new Set(repo.ownVotes(scoped).map(v => v.ideaId));
    const mine = new Set(repo.ownProposalRows(scoped).flatMap(p => p.ideaId ? [p.ideaId] : []));
    return instance.visibleIdeas(tx)
      .map(row => ({ id: row.id, ...textOf(row), status: row.status, topics: row.topics, votes: counts.get(row.id) ?? 0, voted: voted.has(row.id), mine: mine.has(row.id), createdAt: row.createdAt }))
      .sort((a, b) => b.votes - a.votes);
  });
}
export async function voteIdea(ctx: UserContext, ideaId: string): Promise<VoteResult> {
  return userTx(ctx, scoped => {
    const tx = scoped.db!; requireEnabled(tx);
    const row = typeof ideaId === 'string' ? instance.ideaById(tx, ideaId) : undefined;
    if (!row || row.mergedIntoId) fail('NOT_FOUND');
    repo.insertVote(scoped, row.id);
    return voteResult(tx, row.id, true);
  });
}
export async function unvoteIdea(ctx: UserContext, ideaId: string): Promise<VoteResult> {
  return userTx(ctx, scoped => {
    const tx = scoped.db!; requireEnabled(tx);
    if (typeof ideaId !== 'string') fail('NOT_FOUND');
    repo.deleteVote(scoped, ideaId);
    return voteResult(tx, ideaId, false);
  });
}
/** Vorschlag in der Sprache des Kontos; Grenze und Anlegen in einer `BEGIN IMMEDIATE`-Transaktion. */
export async function proposeIdea(ctx: UserContext, input: IdeaTextInput): Promise<{ id: string }> {
  return userTx(ctx, scoped => {
    requireEnabled(scoped.db!);
    const { title, body } = validIdeaText(input);
    const now = new Date();
    if (repo.countOwnProposalsSince(scoped, new Date(now.getTime() - DAY_MS).toISOString()) >= IDEA_PROPOSALS_PER_DAY) fail('IDEA_LIMIT');
    return { id: repo.insertProposal(scoped, { locale: repo.accountLocale(scoped), title, body, state: 'pending', ideaId: null, createdAt: now.toISOString(), decidedAt: null }) };
  });
}
/** Eigene Vorschläge mit Zustand; auch bei ausgeschaltetem Schalter (eigene Daten). */
export async function ownProposals(ctx: UserContext): Promise<OwnProposal[]> {
  return userTx(ctx, scoped => repo.ownProposalRows(scoped));
}

// Verwaltung: jede Funktion prüft die Rolle in der Datenbank, auch bei ausgeschaltetem Schalter.
export async function listProposals(admin: UserContext): Promise<ProposalView[]> {
  return adminTx(admin, tx => instance.pendingProposals(tx));
}
/** Freigeben: legt die Idee an; `other` ergänzt Titel und Text in der anderen Sprache. */
export async function approveProposal(admin: UserContext, proposalId: string, other?: IdeaTextInput | null): Promise<{ ideaId: string }> {
  return adminTx(admin, tx => {
    const proposal = typeof proposalId === 'string' ? instance.pendingProposal(tx, proposalId) : undefined;
    if (!proposal) fail('NOT_FOUND');
    const extra = other ? validIdeaText(other) : null;
    const de = proposal.locale === 'de' ? proposal : extra; const en = proposal.locale === 'en' ? proposal : extra;
    const ideaId = instance.insertIdea(tx, { titleDe: de?.title ?? null, bodyDe: de?.body ?? null, titleEn: en?.title ?? null, bodyEn: en?.body ?? null });
    instance.decideProposal(tx, proposal.id, 'approved', ideaId);
    return { ideaId };
  });
}
/** Ablehnen: der Vorschlag bleibt beim Eigentümer sichtbar, wird aber keine Idee. */
export async function rejectProposal(admin: UserContext, proposalId: string): Promise<void> {
  adminTx(admin, tx => { if (typeof proposalId !== 'string' || !instance.decideProposal(tx, proposalId, 'rejected', null)) fail('NOT_FOUND'); });
}
export async function setIdeaStatus(admin: UserContext, ideaId: string, status: IdeaStatus): Promise<void> {
  adminTx(admin, tx => {
    if (!IDEA_STATUSES.includes(status)) fail('INVALID_STATUS');
    if (!visible(tx, ideaId)) fail('NOT_FOUND');
    instance.updateIdea(tx, ideaId, { status });
  });
}
/** Titel und Text einer Sprache setzen; leerer Titel entfernt die Sprache, außer es ist die letzte. */
export async function setIdeaText(admin: UserContext, ideaId: string, locale: IdeaLocale, input: IdeaTextInput): Promise<void> {
  adminTx(admin, tx => {
    const row = visible(tx, ideaId);
    if (!row || (locale !== 'de' && locale !== 'en')) fail('NOT_FOUND');
    const other = locale === 'de' ? row.titleEn : row.titleDe;
    const cleared = typeof input?.title === 'string' && !input.title.trim();
    if (cleared && other === null) fail('INVALID_TITLE');
    const text = cleared ? { title: null, body: null } : validIdeaText(input);
    instance.updateIdea(tx, ideaId, locale === 'de' ? { titleDe: text.title, bodyDe: text.body } : { titleEn: text.title, bodyEn: text.body });
  });
}
/** Zusammenlegen: Stimmen der Quelle zählen beim Ziel, ohne Doppelte; die Quelle verschwindet aus der Liste. */
export async function mergeIdeas(admin: UserContext, sourceId: string, targetId: string): Promise<void> {
  adminTx(admin, tx => {
    if (sourceId === targetId || !visible(tx, sourceId) || !visible(tx, targetId)) fail('NOT_FOUND');
    instance.mergeIdeaRows(tx, sourceId, targetId);
  });
}
function visible(tx: Db, id: unknown): instance.IdeaRow | undefined {
  const row = typeof id === 'string' ? instance.ideaById(tx, id) : undefined;
  return row && !row.mergedIntoId ? row : undefined;
}

/** Abschnitt `ideas` im Export: eigene Vorschläge und Stimmen, ohne Konto-ID. Nur innerhalb der Export-Transaktion. */
export function exportIdeas(scoped: UserContext): IdeasSection {
  const votes = repo.ownVotes(scoped); const proposals = repo.ownProposalRows(scoped);
  const ids = new Set([...votes.map(v => v.ideaId), ...proposals.flatMap(p => p.ideaId ? [p.ideaId] : [])]);
  return { proposals, votes, topics: instance.visibleIdeas(database(scoped)).filter(i => ids.has(i.id)).map(i => ({ ideaId: i.id, topics: i.topics })) };
}
/**
 * Wiederherstellen (synchron, in der Transaktion von restoreCollection), mit denselben Regeln wie im Betrieb: Texte wie beim
 * Vorschlagen geprüft, neue IDs. Entschiedene Vorschläge (freigegeben, abgelehnt) kommen als Historie mit ihren Zeitstempeln
 * und werden nie wieder offen; ein freigegebener zeigt auf seine Idee, wenn es sie hier gibt. Offene Vorschläge und Stimmen
 * nur bei eingeschaltetem Schalter; offene höchstens bis zur Tagesgrenze, gezählt und gestempelt mit dem Zeitpunkt des
 * Wiederherstellens. Stimmen nur für bekannte Ideen. Was wegfällt, steht als Anzahl in `ideas-proposals-skipped:<n>` bzw.
 * `ideas-votes-skipped:<n>`.
 */
export function restoreIdeas(scoped: UserContext, section: IdeasSection): string[] {
  const tx = scoped.db!;
  if (new Set(section.proposals.map(p => p.id)).size !== section.proposals.length) fail('INVALID_EXPORT');
  for (const item of section.topics ?? []) validIdeaTopics(item.topics);
  const proposals = section.proposals.map(p => ({ ...p, ...validIdeaText(p) }));
  const enabled = ideasEnabled(tx); const now = new Date();
  for (const p of proposals) if (p.state !== 'pending') {
    const ideaId = p.state === 'approved' && p.ideaId ? instance.resolveIdeaId(tx, p.ideaId) : null;
    repo.insertProposal(scoped, { locale: p.locale, title: p.title, body: p.body, state: p.state, ideaId, createdAt: p.createdAt, decidedAt: p.decidedAt ?? p.createdAt });
  }
  let room = enabled ? Math.max(0, IDEA_PROPOSALS_PER_DAY - repo.countOwnProposalsSince(scoped, new Date(now.getTime() - DAY_MS).toISOString())) : 0;
  let skippedProposals = 0;
  for (const p of proposals) if (p.state === 'pending') {
    if (room-- > 0) repo.insertProposal(scoped, { locale: p.locale, title: p.title, body: p.body, state: 'pending', ideaId: null, createdAt: now.toISOString(), decidedAt: null });
    else skippedProposals++;
  }
  let skippedVotes = 0;
  for (const vote of section.votes) {
    const ideaId = enabled ? instance.resolveIdeaId(tx, vote.ideaId) : null;
    if (ideaId) repo.insertVote(scoped, ideaId, vote.createdAt); else skippedVotes++;
  }
  return [...skippedProposals ? [`ideas-proposals-skipped:${skippedProposals}`] : [], ...skippedVotes ? [`ideas-votes-skipped:${skippedVotes}`] : []];
}

export async function setIdeaTopics(admin: UserContext, ideaId: string, topics: unknown): Promise<void> {
  adminTx(admin, tx => {
    const valid = validIdeaTopics(topics);
    const row = instance.ideaById(tx, ideaId);
    if (!row || row.mergedIntoId) fail('NOT_FOUND');
    instance.updateIdea(tx, ideaId, { topics: valid });
  });
}
