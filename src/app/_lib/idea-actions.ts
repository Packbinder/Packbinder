'use server';
import { fail } from '@/core/collection/rules';
import { proposeIdea, unvoteIdea, voteIdea } from '@/core/ideas/ideas';
import { userAction } from './action';

// Ideen (Spec Umzug §4, Plan I1): abstimmen, zurücknehmen und vorschlagen für angemeldete Konten. Verwaltung in admin-actions.ts,
// Lesen (Liste, eigene Vorschläge) direkt über den Kern; Schnittstelle: docs/architektur/ideen.md.
const id = (value: unknown): string => { if (typeof value !== 'string') fail('BAD_REQUEST'); return value.slice(0, 200); };
const field = (form: FormData, key: string, max: number) => { const v = form.get(key); return typeof v === 'string' ? v.slice(0, max) : ''; };

export const voteIdeaAction = userAction(async (ctx, ideaId: string) => voteIdea(ctx, id(ideaId)));
export const unvoteIdeaAction = userAction(async (ctx, ideaId: string) => unvoteIdea(ctx, id(ideaId)));
/** Formularfelder `title` und `body`; Längen prüft der Kern (Titel bis 80, Text bis 500 Zeichen). */
export const proposeIdeaAction = userAction(async (ctx, form: FormData) => proposeIdea(ctx, { title: field(form, 'title', 1000), body: field(form, 'body', 5000) }));
