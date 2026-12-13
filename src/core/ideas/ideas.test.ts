import { afterEach, expect, test, vi } from 'vitest';
import { collectionDb } from '../../../tests/helpers/collection';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { deleteUserChecked } from '../auth/account';
import { idea, ideaProposal, ideaVote } from '../db/schema/ideas';
import { user } from '../db/schema/auth';
import { addEntry } from '../collection/commands';
import { exportCollection } from '../exchange/export';
import { exportSchema } from '../exchange/format';
import { restoreCollection } from '../exchange/restore';
import { accountRestoreState } from '../exchange/repo/data';
import { collectionTransaction } from '../collection/commands';
import {
  IDEA_PROPOSALS_PER_DAY, approveProposal, ideasEnabled, listIdeas, listProposals, mergeIdeas, ownProposals, proposeIdea,
  rejectProposal, setIdeaStatus, setIdeaText, setIdeasEnabled, unvoteIdea, voteIdea, SEED_IDEA_COUNT,
} from './ideas';
import { EXTRA_IDEAS } from './seed-upgrade';
import { SEED_IDEAS } from './seed';
import { insertProposal } from './repo/ideas';
import { eq } from 'drizzle-orm';

// Plan Umzug Teil 3, I1 (Spec §4): Ideen, Stimmen und Vorschläge im Kern. Andere Konten sehen nur Zahlen, nie wer gestimmt
// oder vorgeschlagen hat; Admin-Funktionen nur für Admins.
const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
const code = async (work: Promise<unknown>) => work.then(() => 'ok', (error: { body?: { code?: string } }) => error.body?.code ?? String(error));

async function setup() {
  const d = await collectionDb(tmp(), cleanup);
  d.db.update(user).set({ locale: 'en' }).where(eq(user.id, 'c')).run();
  await setIdeasEnabled(d.a, true);
  return d;
}
async function approvedIdea(d: Awaited<ReturnType<typeof setup>>, by = d.b, title = 'Synthetic idea') {
  const { id } = await proposeIdea(by, { title, body: 'Synthetic body' });
  return (await approveProposal(d.a, id)).ideaId;
}
/** Ideen außerhalb des Startbestands (seit I3 liegt er nach dem Einschalten in der Liste). */
const fresh = (ctx: Parameters<typeof listIdeas>[0]) =>
  listIdeas(ctx).then(views => views.filter(v => ![...SEED_IDEAS, ...EXTRA_IDEAS].some(s => s.titleDe === v.title.de)));

test('the switch is off by default; only an admin turns it on; while off nobody votes or proposes', async () => {
  const d = await collectionDb(tmp(), cleanup);
  expect(ideasEnabled(d.db)).toBe(false);
  expect(await code(setIdeasEnabled(d.b, true))).toBe('FORBIDDEN');
  expect(await code(listIdeas(d.b))).toBe('IDEAS_DISABLED');
  expect(await code(proposeIdea(d.b, { title: 'x', body: '' }))).toBe('IDEAS_DISABLED');
  expect(await code(voteIdea(d.b, 'x'))).toBe('IDEAS_DISABLED');
  expect(await code(unvoteIdea(d.b, 'x'))).toBe('IDEAS_DISABLED');
  // Der Admin sieht bei ausgeschaltetem Schalter noch keine Ideen; der Startbestand kommt erst beim Einschalten.
  expect(await listIdeas(d.a)).toEqual([]);
  await setIdeasEnabled(d.a, true);
  expect(ideasEnabled(d.db)).toBe(true);
  expect(await listIdeas(d.b)).toEqual(expect.arrayContaining([expect.objectContaining({ title: { de: 'Scan per Foto', en: 'Scan by photo' }, status: 'open' })]));
  expect(await listIdeas(d.b)).toHaveLength(SEED_IDEA_COUNT);
  await setIdeasEnabled(d.a, false);
  expect(ideasEnabled(d.db)).toBe(false);
});

test('a proposal is in the language of the account, checked for length and visible only after approval', async () => {
  const d = await setup();
  expect(await code(proposeIdea(d.b, { title: '  ', body: '' }))).toBe('INVALID_TITLE');
  expect(await code(proposeIdea(d.b, { title: 'x'.repeat(81), body: '' }))).toBe('INVALID_TITLE');
  expect(await code(proposeIdea(d.b, { title: 'ok', body: 'x'.repeat(501) }))).toBe('INVALID_IDEA_TEXT');
  const de = await proposeIdea(d.b, { title: ` ${'t'.repeat(80)} `, body: 'x'.repeat(500) });
  const en = await proposeIdea(d.c, { title: 'English idea', body: '' });
  expect(await fresh(d.b)).toEqual([]); // Vorschläge sind noch nicht freigegeben; die Liste zeigt nur Ideen.
  expect((await ownProposals(d.b)).map(p => [p.id, p.locale, p.state, p.title.length])).toEqual([[de.id, 'de', 'pending', 80]]);
  expect((await listProposals(d.a)).map(p => [p.id, p.locale])).toEqual([[de.id, 'de'], [en.id, 'en']]);
  // Der Admin ergänzt die andere Sprache beim Freigeben.
  const { ideaId } = await approveProposal(d.a, en.id, { title: 'Englische Idee', body: 'Ergänzt' });
  expect(await code(approveProposal(d.a, en.id))).toBe('NOT_FOUND');
  await rejectProposal(d.a, de.id);
  expect(await code(rejectProposal(d.a, de.id))).toBe('NOT_FOUND');
  expect(await listProposals(d.a)).toEqual([]);
  expect(await fresh(d.b)).toEqual([expect.objectContaining({ id: ideaId, title: { de: 'Englische Idee', en: 'English idea' }, body: { de: 'Ergänzt', en: '' }, status: 'open', votes: 0, voted: false, mine: false })]);
  expect((await fresh(d.c))[0].mine).toBe(true);
  expect((await ownProposals(d.c))[0]).toMatchObject({ state: 'approved', ideaId });
  expect((await ownProposals(d.b))[0]).toMatchObject({ state: 'rejected', ideaId: null });
});

test(`at most ${IDEA_PROPOSALS_PER_DAY} proposals per account within 24 hours, counted in the same transaction`, async () => {
  const d = await setup();
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-26T08:00:00Z'));
  for (let i = 0; i < IDEA_PROPOSALS_PER_DAY; i++) await proposeIdea(d.b, { title: `Idea ${i}`, body: '' });
  expect(await code(proposeIdea(d.b, { title: 'one more', body: '' }))).toBe('IDEA_LIMIT');
  // Ablehnen gibt keinen Platz frei; ein anderes Konto hat seine eigene Grenze.
  await rejectProposal(d.a, (await listProposals(d.a))[0].id);
  expect(await code(proposeIdea(d.b, { title: 'one more', body: '' }))).toBe('IDEA_LIMIT');
  expect(await code(proposeIdea(d.c, { title: 'other account', body: '' }))).toBe('ok');
  vi.setSystemTime(new Date('2026-10-27T08:00:01Z'));
  expect(await code(proposeIdea(d.b, { title: 'next day', body: '' }))).toBe('ok');
  expect((await ownProposals(d.b)).length).toBe(IDEA_PROPOSALS_PER_DAY + 1);
});

test('one vote per account and idea, revocable; only visible ideas can be voted', async () => {
  const d = await setup();
  const ideaId = await approvedIdea(d);
  expect(await voteIdea(d.b, ideaId)).toEqual({ votes: 1, voted: true });
  expect(await voteIdea(d.b, ideaId)).toEqual({ votes: 1, voted: true });
  expect(await voteIdea(d.c, ideaId)).toEqual({ votes: 2, voted: true });
  expect(await unvoteIdea(d.b, ideaId)).toEqual({ votes: 1, voted: false });
  expect(await unvoteIdea(d.b, ideaId)).toEqual({ votes: 1, voted: false });
  expect(await code(voteIdea(d.b, 'unknown'))).toBe('NOT_FOUND');
  const pending = await proposeIdea(d.b, { title: 'Pending', body: '' });
  expect(await code(voteIdea(d.b, pending.id))).toBe('NOT_FOUND');
});

test('two accounts: nobody sees foreign votes or authors, only numbers; lists are ordered by votes', async () => {
  const d = await setup();
  const first = await approvedIdea(d, d.b, 'First');
  const second = await approvedIdea(d, d.b, 'Second');
  await voteIdea(d.b, first); await voteIdea(d.b, second); await voteIdea(d.c, second);
  await proposeIdea(d.b, { title: 'Pending of B', body: '' });
  const asC = await fresh(d.c);
  expect(asC.map(i => [i.id, i.votes, i.voted, i.mine])).toEqual([[second, 2, true, false], [first, 1, false, false]]);
  // Kein Ergebnis eines anderen Kontos und keine Admin-Liste enthält die Kennung von B.
  for (const result of [asC, await ownProposals(d.c), await listProposals(d.a), await listIdeas(d.a)]) expect(JSON.stringify(result)).not.toContain('"b"');
  expect(Object.keys(asC[0]).sort()).toEqual(['body', 'createdAt', 'id', 'mine', 'status', 'title', 'topics', 'voted', 'votes']);
  expect(Object.keys((await listProposals(d.a))[0]).sort()).toEqual(['body', 'createdAt', 'id', 'locale', 'title']);
});

test('admin sets status and texts, merges ideas without duplicate votes; nothing of it for non-admins', async () => {
  const d = await setup();
  const keep = await approvedIdea(d, d.b, 'Keep');
  const gone = await approvedIdea(d, d.c, 'Gone');
  const older = await approvedIdea(d, d.c, 'Older');
  await voteIdea(d.b, keep); await voteIdea(d.b, gone); await voteIdea(d.c, gone); await voteIdea(d.c, older);
  for (const work of [setIdeaStatus(d.b, keep, 'planned'), setIdeaText(d.b, keep, 'en', { title: 'x', body: '' }), mergeIdeas(d.b, gone, keep),
    approveProposal(d.b, 'x'), rejectProposal(d.b, 'x'), listProposals(d.b)]) expect(await code(work)).toBe('FORBIDDEN');
  expect(await code(setIdeaStatus(d.a, keep, 'offen' as never))).toBe('INVALID_STATUS');
  await setIdeaStatus(d.a, keep, 'planned');
  await setIdeaText(d.a, keep, 'en', { title: 'Keep (en)', body: 'Body' });
  expect(await code(setIdeaText(d.a, keep, 'en', { title: 'x'.repeat(81), body: '' }))).toBe('INVALID_TITLE');
  // Ohne Titel fällt die Sprache weg, aber nie die letzte.
  await setIdeaText(d.a, keep, 'de', { title: '', body: '' });
  expect(await code(setIdeaText(d.a, keep, 'en', { title: '', body: '' }))).toBe('INVALID_TITLE');
  await mergeIdeas(d.a, older, gone);
  await mergeIdeas(d.a, gone, keep);
  expect(await code(mergeIdeas(d.a, keep, keep))).toBe('NOT_FOUND');
  expect(await code(mergeIdeas(d.a, gone, keep))).toBe('NOT_FOUND');
  expect((await fresh(d.b)).map(i => [i.id, i.votes, i.voted, i.status, i.title])).toEqual([[keep, 2, true, 'planned', { de: null, en: 'Keep (en)' }]]);
  // Vorschläge zeigen auf die Idee, in der ihre aufgegangen ist; zusammengelegte Ideen nehmen keine Stimmen mehr an.
  expect((await ownProposals(d.c)).map(p => p.ideaId)).toEqual([keep, keep]);
  expect(await code(voteIdea(d.b, gone))).toBe('NOT_FOUND');
  expect(d.db.select().from(idea).where(eq(idea.id, older)).get()?.mergedIntoId).toBe(keep);
});

test('deleting an account removes its votes and proposals; approved ideas stay without author', async () => {
  const d = await setup();
  const ideaId = await approvedIdea(d);
  await voteIdea(d.b, ideaId); await voteIdea(d.c, ideaId);
  await proposeIdea(d.b, { title: 'Open proposal', body: '' });
  d.db.$client.transaction(() => deleteUserChecked(d.db, 'b')).immediate();
  expect(d.db.select().from(ideaVote).where(eq(ideaVote.userId, 'b')).all()).toEqual([]);
  expect(d.db.select().from(ideaProposal).where(eq(ideaProposal.userId, 'b')).all()).toEqual([]);
  expect(await listProposals(d.a)).toEqual([]);
  expect((await fresh(d.c)).map(i => [i.id, i.votes, i.mine])).toEqual([[ideaId, 1, false]]);
});

test('own votes and proposals travel with the export; votes and proposals do not block a restore', async () => {
  const d = await setup();
  const ideaId = await approvedIdea(d);
  await voteIdea(d.b, ideaId);
  const pending = await proposeIdea(d.b, { title: 'Pending', body: 'Text' });
  await rejectProposal(d.a, (await proposeIdea(d.b, { title: 'Rejected', body: '' })).id);
  await addEntry(d.b, d.input);
  const doc = await exportCollection(d.b);
  expect(exportSchema.safeParse(doc).success).toBe(true);
  expect(doc.ideas?.votes.map(v => v.ideaId)).toEqual([ideaId]);
  expect(doc.ideas?.proposals.map(p => [p.title, p.state]).sort()).toEqual([['Pending', 'pending'], ['Rejected', 'rejected'], ['Synthetic idea', 'approved']]);
  expect(JSON.stringify(doc.ideas)).not.toContain('"b"');
  // C hat schon abgestimmt und gilt trotzdem als leer; eine Stimme für eine unbekannte Idee wird gemeldet, nicht übernommen.
  await voteIdea(d.c, ideaId);
  expect(collectionTransaction(d.c, scoped => accountRestoreState(scoped)).empty).toBe(true);
  const withUnknown = { ...doc, ideas: { ...doc.ideas!, votes: [...doc.ideas!.votes, { ideaId: 'elsewhere', createdAt: doc.createdAt }] } };
  expect((await restoreCollection(d.c, JSON.stringify(withUnknown))).warnings).toEqual(['ideas-votes-skipped:1']);
  expect((await fresh(d.c)).map(i => [i.id, i.votes, i.voted, i.mine])).toEqual([[ideaId, 2, true, true]]);
  const restored = await ownProposals(d.c);
  expect(restored.map(p => [p.title, p.state, p.ideaId]).sort()).toEqual([['Pending', 'pending', null], ['Rejected', 'rejected', null], ['Synthetic idea', 'approved', ideaId]]);
  expect(restored.every(p => p.id !== pending.id)).toBe(true);
  expect((await listProposals(d.a)).length).toBe(2);
});

test('a restore validates proposals like a new one and rejects duplicates', async () => {
  const d = await setup();
  await proposeIdea(d.b, { title: 'Valid', body: '' });
  const doc = await exportCollection(d.b);
  const broken = { ...doc, ideas: { ...doc.ideas!, proposals: doc.ideas!.proposals.map(p => ({ ...p, title: ' ' })) } };
  expect(await code(restoreCollection(d.c, JSON.stringify(broken)))).toBe('INVALID_TITLE');
  const twice = { ...doc, ideas: { ...doc.ideas!, proposals: [...doc.ideas!.proposals, ...doc.ideas!.proposals] } };
  expect(await code(restoreCollection(d.c, JSON.stringify(twice)))).toBe('INVALID_EXPORT');
  expect(await ownProposals(d.c)).toEqual([]);
});

// Nachbesserung PR #56 (Codex medium 1): Wiederherstellen umgeht weder Schalter noch Tagesgrenze. Offene Vorschläge zählen mit dem
// Zeitpunkt des Wiederherstellens; entschiedene kommen als Historie und werden nie wieder offen.
const OLD = '2020-01-01T00:00:00.000Z';
async function craftedExport(d: Awaited<ReturnType<typeof setup>>, ideaId: string, pending: number) {
  const doc = await exportCollection(d.b);
  const proposals = [
    ...Array.from({ length: pending }, (_, i) => ({ id: `p${i}`, locale: 'de' as const, title: `Offen ${i}`, body: '', state: 'pending' as const, ideaId: null, createdAt: OLD, decidedAt: null })),
    { id: 'approved', locale: 'de' as const, title: 'Freigegeben', body: '', state: 'approved' as const, ideaId, createdAt: OLD, decidedAt: OLD },
    { id: 'rejected', locale: 'de' as const, title: 'Abgelehnt', body: '', state: 'rejected' as const, ideaId: null, createdAt: OLD, decidedAt: OLD },
  ];
  return { ...doc, ideas: { proposals, votes: [{ ideaId, createdAt: OLD }, { ideaId: 'elsewhere', createdAt: OLD }] } };
}

test('while ideas are off a restore keeps only decided proposals as history; open ones and votes are skipped and counted', async () => {
  const d = await setup();
  const ideaId = await approvedIdea(d);
  const doc = await craftedExport(d, ideaId, 7);
  await setIdeasEnabled(d.a, false);
  expect((await restoreCollection(d.c, JSON.stringify(doc))).warnings).toEqual(['ideas-proposals-skipped:7', 'ideas-votes-skipped:2']);
  expect((await ownProposals(d.c)).map(p => [p.title, p.state, p.ideaId])).toEqual([['Freigegeben', 'approved', ideaId], ['Abgelehnt', 'rejected', null]]);
  expect(await listProposals(d.a)).toEqual([]);
  expect(d.db.select().from(ideaVote).where(eq(ideaVote.userId, 'c')).all()).toEqual([]);
});

test('a restore takes open proposals only up to the daily limit counted at restore time; votes only for known ideas', async () => {
  const d = await setup();
  const ideaId = await approvedIdea(d);
  await proposeIdea(d.c, { title: 'Heute 1', body: '' }); await proposeIdea(d.c, { title: 'Heute 2', body: '' });
  const doc = await craftedExport(d, ideaId, 7);
  const before = Date.now();
  expect((await restoreCollection(d.c, JSON.stringify(doc))).warnings).toEqual([`ideas-proposals-skipped:${7 - (IDEA_PROPOSALS_PER_DAY - 2)}`, 'ideas-votes-skipped:1']);
  const own = await ownProposals(d.c);
  const restoredOpen = own.filter(p => p.title.startsWith('Offen'));
  expect(restoredOpen.map(p => p.title)).toEqual(['Offen 0', 'Offen 1', 'Offen 2']);
  expect(restoredOpen.every(p => p.state === 'pending' && Date.parse(p.createdAt) >= before)).toBe(true);
  expect(own.filter(p => p.state !== 'pending').map(p => [p.title, p.state, p.createdAt])).toEqual([['Freigegeben', 'approved', OLD], ['Abgelehnt', 'rejected', OLD]]);
  expect(await code(proposeIdea(d.c, { title: 'Noch einer', body: '' }))).toBe('IDEA_LIMIT');
  expect((await fresh(d.c)).map(i => [i.id, i.votes, i.voted, i.mine])).toEqual([[ideaId, 1, true, true]]);
});

// Nachbesserung PR #56 (Codex medium 2): keine Gesamtgrenze für Vorschläge; nur RESTORE_MAX_BYTES begrenzt die Datei.
test('more than 1,000 proposals travel through export and restore', async () => {
  const d = await setup();
  for (let i = 0; i < 1001; i++) insertProposal(d.b, { locale: 'de', title: `Alt ${i}`, body: '', state: 'rejected', ideaId: null, createdAt: OLD, decidedAt: OLD });
  const doc = await exportCollection(d.b);
  expect(doc.ideas?.proposals).toHaveLength(1001);
  expect((await restoreCollection(d.c, JSON.stringify(doc))).warnings).toEqual([]);
  expect(await ownProposals(d.c)).toHaveLength(1001);
});
