'use client';
import { IDEA_TOPICS, type IdeaTopic } from '@/core/ideas/topics';
import { SelectField } from './form-field';
import { Lightbulb } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { useAdminCall } from './admin-call';
import { FormAlert, useFieldError } from './form-alert';
import { Field } from './form-field';
import { pickIdeaText } from './idea-text';
import { Section } from './page-header';
import { useActionForm } from './use-action-form';
import { EmptyState } from './states';
import type { IdeaView, OwnProposal } from '@/core/ideas/ideas';

const STATUS_KEYS = { open: 'statusOpen', planned: 'statusPlanned', done: 'statusDone' } as const;
const STATE_KEYS = { pending: 'proposalPending', approved: 'proposalApproved', rejected: 'proposalRejected' } as const;

/** Eine freigegebene Idee: Titel und kurzer Text in der Sprache der Seite (sonst die andere), Status, Stimmenzahl und der Knopf. */
function IdeaItem({ idea, vote, unvote }: {
  idea: IdeaView;
  vote: (id: string) => Promise<ActionResult<{ votes: number; voted: boolean }>>;
  unvote: (id: string) => Promise<ActionResult<{ votes: number; voted: boolean }>>;
}) {
  const t = useTranslations('ideas');
  const { run, pending, failure } = useAdminCall();
  const [voted, setVoted] = useState(idea.voted);
  const [votes, setVotes] = useState(idea.votes);
  const locale = useLocale();
  async function toggle() {
    const before = { voted, votes };
    setVoted(!voted); setVotes(votes + (voted ? -1 : 1));
    const ok = await run(() => (voted ? unvote(idea.id) : vote(idea.id)), data => { setVoted(data.voted); setVotes(data.votes); });
    if (!ok) { setVoted(before.voted); setVotes(before.votes); }
  }
  return (
    <Card variant="row" as="li" className="grid gap-2 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-1">
          <h3 className="font-semibold">{pickIdeaText(idea.title, locale)}</h3>
          {(() => { const body = pickIdeaText(idea.body, locale); return body ? <p className="text-small text-muted-foreground">{body}</p> : null; })()}
        </div>
        <Badge variant={idea.status === 'open' ? 'secondary' : idea.status === 'planned' ? 'accent' : 'muted'}>{t(STATUS_KEYS[idea.status])}</Badge>
      </div>
      <div className="flex flex-wrap gap-1">{idea.topics.map(topic => <Badge key={topic} variant="outline">{t(`topics.${topic}`)}</Badge>)}</div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-small text-muted-foreground tabular-nums" aria-label={t('votesLabel', { count: votes })}>{t('votes', { count: votes })}</span>
        <Button size="sm" variant={voted ? 'outline' : 'secondary'} disabled={pending} aria-pressed={voted} onClick={() => void toggle()}>
          {voted ? t('unvote') : t('vote')}
        </Button>
      </div>
      <FormAlert code={failure} />
    </Card>
  );
}

/** Eigene Vorschlag mit seinem Zustand; andere Konten sehen nie, wer vorgeschlagen hat. */
function OwnProposalItem({ proposal }: { proposal: OwnProposal }) {
  const t = useTranslations('ideas');
  return (
    <Card variant="row" as="li" className="grid gap-1 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-normal">{proposal.title}</span>
        <Badge variant={proposal.state === 'pending' ? 'secondary' : proposal.state === 'approved' ? 'accent' : 'muted'}>{t(STATE_KEYS[proposal.state])}</Badge>
      </div>
      {proposal.body && <p className="text-small text-muted-foreground">{proposal.body}</p>}
    </Card>
  );
}

/**
 * Seite „Ideen“ (Spec Umzug §4, Plan I2): freigegebene Ideen nach Stimmen, abstimmen und zurücknehmen (eine Stimme je
 * Konto und Idee), Vorschlagsformular (Titel bis 80, Text bis 500, höchstens 5 am Tag) und eigene Vorschläge.
 */
export function IdeasList({ ideas, proposals, actions: scoped }: {
  ideas: IdeaView[]; proposals: OwnProposal[];
  actions: {
    vote: ScopedAction<[string], { votes: number; voted: boolean }>;
    unvote: ScopedAction<[string], { votes: number; voted: boolean }>;
    propose: ScopedAction<[FormData], { id: string }>;
  };
}) {
  const t = useTranslations('ideas');
  const router = useRouter();
  const bound = useScopedActions(scoped)!;
  const [topic, setTopic] = useState<IdeaTopic | ''>('');
  const filtered = topic ? ideas.filter(i => i.topics.includes(topic)) : ideas;
  const [proposed, setProposed] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm('idea-propose', bound.propose, () => { setProposed(true); router.refresh(); });
  const fieldError = useFieldError(failure);
  return (
    <div className="grid gap-6">
      <Section flush id="ideas-list" title={t('listTitle')}>
        <SelectField id="idea-topic" label={t('topicFilter')} value={topic} onChange={e => setTopic(e.target.value as IdeaTopic | '')} options={[{ value: '', label: t('allTopics') }, ...IDEA_TOPICS.map(value => ({ value, label: t(`topics.${value}`) }))]} />
        {filtered.length
          ? <ul aria-label={t('listTitle')} className="grid gap-3">{filtered.map(idea => <IdeaItem key={idea.id} idea={idea} vote={bound.vote} unvote={bound.unvote} />)}</ul>
          : <EmptyState icon={Lightbulb} title={t('emptyTitle')} body={t('emptyBody')} />}
      </Section>
      <Section flush id="ideas-propose" title={t('proposeTitle')}>
        {proposed
          ? <Notice role="status">{t('proposed')}</Notice>
          : (
            <Card as="form" ref={formRef} onSubmit={onSubmit} className="grid gap-4 p-5" noValidate>
              <FormAlert code={failure && !failure.field ? failure.code : null} />
              <Field id="idea-title" label={t('titleLabel')} hint={t('titleHint')} error={fieldError('title')}>
                <Input id="idea-title" name="title" autoComplete="off" maxLength={80} required aria-invalid={!!fieldError('title') || undefined} />
              </Field>
              <Field id="idea-body" label={t('bodyLabel')} hint={t('bodyHint')} error={fieldError('body')}>
                <Textarea id="idea-body" name="body" maxLength={500} rows={4} aria-invalid={!!fieldError('body') || undefined} />
              </Field>
              <Button type="submit" disabled={pending} className="w-full sm:w-fit">{t('propose')}</Button>
            </Card>
          )}
      </Section>
      {proposals.length > 0 && (
        <Section flush id="ideas-own" title={t('ownTitle')}>
          <ul aria-label={t('ownTitle')} className="grid gap-3">{proposals.map(p => <OwnProposalItem key={p.id} proposal={p} />)}</ul>
        </Section>
      )}
    </div>
  );
}
