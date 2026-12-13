'use client';
import { IDEA_TOPICS, type IdeaTopic } from '@/core/ideas/topics';
import { CheckInput } from '@/components/ui/radio';
import { Plus, ThumbsUp } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ActionResult } from '@/app/_lib/errors';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { useAdminCall } from './admin-call';
import { DialogForm, TriggerDialog } from './dialogs';
import { FormAlert } from './form-alert';
import { Field, SelectField } from './form-field';
import { pickIdeaText } from './idea-text';
import { Section } from './page-header';
import { useActionForm } from './use-action-form';
import { SwitchRow } from './admin-instance';
import { RowHead } from './row-head';
import { EmptyState } from './states';
import type { IdeaLocale, IdeaStatus, IdeaView, ProposalView } from '@/core/ideas/ideas';

type EnabledActions = { setEnabled: ScopedAction<[boolean], object> };
type ProposalActions = {
  approve: ScopedAction<[string, FormData | null], { ideaId: string }>;
  reject: ScopedAction<[string], object>;
};
type IdeaActions = {
  setTopics: ScopedAction<[string, IdeaTopic[]], object>;
  setStatus: ScopedAction<[string, IdeaStatus], object>;
  setText: ScopedAction<[string, IdeaLocale, FormData], object>;
  merge: ScopedAction<[string, string], object>;
};
/** An die Bausteine gebunden (ohne Kontokennung; `useScopedActions`). */
type Bound = {
  setTopics: (id: string, topics: IdeaTopic[]) => Promise<ActionResult<object>>;
  setEnabled: (enabled: boolean) => Promise<ActionResult<object>>;
  approve: (id: string, data: FormData | null) => Promise<ActionResult<{ ideaId: string }>>;
  reject: (id: string) => Promise<ActionResult<object>>;
  setStatus: (id: string, status: IdeaStatus) => Promise<ActionResult<object>>;
  setText: (id: string, locale: IdeaLocale, data: FormData) => Promise<ActionResult<object>>;
  merge: (sourceId: string, targetId: string) => Promise<ActionResult<object>>;
};

/** Freigeben: die andere Sprache lässt sich ergänzen (leerer Titel: keine Ergänzung); die Sprache des Vorschlags steht fest. */
function ApproveDialog({ proposal, other, action, onDone }: { proposal: ProposalView; other: 'de' | 'en'; action: Bound['approve']; onDone: () => void }) {
  const t = useTranslations('ideas');
  const otherName = t(other === 'de' ? 'german' : 'english');
  const { formRef, onSubmit, pending, failure } = useActionForm(`idea-approve-${proposal.id}`, data => action(proposal.id, data), () => { onDone(); });
  return (
    <DialogForm ref={formRef} onSubmit={onSubmit} noValidate title={t('approveTitle')} body={t('approveBody', { title: proposal.title, other: t(other === 'de' ? 'german' : 'english') })}
      pending={pending} submit={t('approve')}>
      <Field id={`idea-approve-${proposal.id}-title`} label={t('approveOtherTitle', { other: otherName })} hint={t('approveOtherHint')}>
        <Input id={`idea-approve-${proposal.id}-title`} name="title" autoComplete="off" maxLength={80} />
      </Field>
      <Field id={`idea-approve-${proposal.id}-body`} label={t('approveOtherBody', { other: otherName })}>
        <Textarea id={`idea-approve-${proposal.id}-body`} name="body" maxLength={500} rows={3} />
      </Field>
      <FormAlert code={failure?.code} />
    </DialogForm>
  );
}

/** Ein offener Vorschlag: Freigeben (mit Dialog für die andere Sprache) und Ablehnen. */
function ProposalItem({ proposal, actions, notify, onApproved }: { proposal: ProposalView; actions: Pick<Bound, 'approve' | 'reject'>; notify: (text: string) => void; onApproved: () => void }) {
  const t = useTranslations('ideas');
  const { run, pending, failure } = useAdminCall();
  const [open, setOpen] = useState(false);
  const other = proposal.locale === 'de' ? 'en' : 'de';
  return (
    <Card variant="row" as="li" className="grid gap-2 py-4">
      <RowHead tall title={proposal.title} detail={proposal.body}>
        <Badge variant="secondary">{t(proposal.locale === 'de' ? 'german' : 'english')}</Badge>
      </RowHead>
      <div className="flex flex-wrap gap-2">
        <TriggerDialog open={open} onOpenChange={setOpen} trigger={<Button variant="secondary" size="sm" disabled={pending} aria-label={t('approveFor', { title: proposal.title })}>{t('approve')}</Button>}>
          <ApproveDialog proposal={proposal} other={other} action={actions.approve} onDone={() => { setOpen(false); notify(t('approvedDone', { title: proposal.title })); onApproved(); }} />
        </TriggerDialog>
        <Button size="sm" variant="outline" disabled={pending} aria-label={t('rejectFor', { title: proposal.title })}
          onClick={() => void run(() => actions.reject(proposal.id), () => notify(t('rejectedDone', { title: proposal.title })))}>
          {t('reject')}
        </Button>
      </div>
      <FormAlert code={failure} />
    </Card>
  );
}

/** Eine Idee der Verwaltung: Status wählen, Texte je Sprache bearbeiten, Zusammenlegen als Ziel. */
function AdminIdeaItem({ idea, actions, notify, onSaved }: { idea: IdeaView; actions: Pick<Bound, 'setStatus' | 'setText' | 'setTopics'>; notify: (text: string) => void; onSaved: () => void }) {
  const t = useTranslations('ideas');
  const locale = useLocale();
  const { run, pending, failure } = useAdminCall();
  const [topics, setTopics] = useState(idea.topics);
  const [status, setStatus] = useState<IdeaStatus>(idea.status);
  return (
    <Card variant="row" as="li" className="grid gap-3 py-4">
      <RowHead tall title={pickIdeaText(idea.title, locale)} detail={t('votes', { count: idea.votes })}>
        <Badge variant={idea.mine ? 'accent' : 'outline'}>{idea.mine ? t('mine') : t('other')}</Badge>
      </RowHead>
      <div className="flex flex-wrap items-end gap-2">
        <SelectField id={`idea-status-${idea.id}`} label={t('statusLabel')} className="w-full sm:w-56" value={status} disabled={pending}
          onChange={event => { const next = event.target.value as IdeaStatus; const before = status; setStatus(next);
            void run(() => actions.setStatus(idea.id, next), () => notify(t('statusSaved', { title: pickIdeaText(idea.title, locale) }))).then(ok => { if (!ok) setStatus(before); }); }}
          options={[{ value: 'open', label: t('statusOpen') }, { value: 'planned', label: t('statusPlanned') }, { value: 'done', label: t('statusDone') }]} />
        <TextDialog idea={idea} locale="de" action={actions.setText} onDone={() => { notify(t('textSaved', { title: pickIdeaText(idea.title, locale) })); onSaved(); }} />
        <TextDialog idea={idea} locale="en" action={actions.setText} onDone={() => { notify(t('textSaved', { title: pickIdeaText(idea.title, locale) })); onSaved(); }} />
      </div>
      <fieldset className="grid gap-2">
        <legend className="text-small font-normal">{t('topicLabel')}</legend>
        <div className="flex flex-wrap gap-3">{IDEA_TOPICS.map(topic => <label key={topic} className="flex items-center gap-2 text-small">
          <CheckInput checked={topics.includes(topic)} disabled={pending} onChange={e => {
            const next = e.target.checked ? [...topics, topic] : topics.filter(v => v !== topic);
            const before = topics; setTopics(next);
            void run(() => actions.setTopics(idea.id, next), onSaved).then(ok => { if (!ok) setTopics(before); });
          }} />{t(`topics.${topic}`)}
        </label>)}</div>
      </fieldset>
      <FormAlert code={failure} />
    </Card>
  );
}

/**
 * Titel und Text einer Sprache bearbeiten; leerer Titel entfernt die Sprache, außer es ist die letzte (Kern). Nach dem Speichern
 * schließt der Dialog und die Seite lädt neu (Nachbesserung PR #56): Liste und erneut geöffnetes Formular zeigen den gespeicherten Text.
 */
function TextDialog({ idea, locale, action, onDone }: { idea: IdeaView; locale: 'de' | 'en'; action: Bound['setText']; onDone: () => void }) {
  const t = useTranslations('ideas');
  const [open, setOpen] = useState(false);
  const current = locale === 'de' ? idea.title.de : idea.title.en;
  const body = locale === 'de' ? idea.body.de : idea.body.en;
  return (
    <TriggerDialog open={open} onOpenChange={setOpen} trigger={(
      <Button size="sm" variant="outline" aria-label={t('editFor', { language: t(locale === 'de' ? 'german' : 'english'), title: pickIdeaText(idea.title, locale) })}>
        {t('editText', { language: t(locale === 'de' ? 'german' : 'english') })}
      </Button>
    )}>
      <TextForm key={`${current ?? ''}\n${body ?? ''}`} ideaId={idea.id} locale={locale} title={current ?? ''} body={body ?? ''} action={action} onDone={() => { setOpen(false); onDone(); }} />
    </TriggerDialog>
  );
}

function TextForm({ ideaId, locale, title, body, action, onDone }: { ideaId: string; locale: 'de' | 'en'; title: string; body: string; action: Bound['setText']; onDone: () => void }) {
  const t = useTranslations('ideas');
  const { formRef, onSubmit, pending, failure } = useActionForm(`idea-text-${ideaId}-${locale}`, data => action(ideaId, locale, data), onDone);
  return (
    <DialogForm ref={formRef} onSubmit={onSubmit} noValidate title={t('editTitle', { language: t(locale === 'de' ? 'german' : 'english') })} body={t('editBody', { language: t(locale === 'de' ? 'german' : 'english') })}
      pending={pending} submit={t('saveText')}>
      <Field id={`idea-text-${ideaId}-${locale}-title`} label={t('titleLabel')} hint={t('editHint')}>
        <Input id={`idea-text-${ideaId}-${locale}-title`} name="title" autoComplete="off" maxLength={80} defaultValue={title} />
      </Field>
      <Field id={`idea-text-${ideaId}-${locale}-body`} label={t('bodyLabel')}>
        <Textarea id={`idea-text-${ideaId}-${locale}-body`} name="body" maxLength={500} rows={3} defaultValue={body} />
      </Field>
      <FormAlert code={failure?.code} />
    </DialogForm>
  );
}

/** Zusammenlegen: Quelle in ein Ziel wählen; die Stimmen der Quelle zählen beim Ziel ohne Doppelte. */
function MergeDialog({ ideas, action, onDone }: { ideas: { id: string; title: string }[]; action: Bound['merge']; onDone: () => void }) {
  const t = useTranslations('ideas');
  const tc = useTranslations('common');
  const { run, pending, failure } = useAdminCall();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(''); const [target, setTarget] = useState('');
  const option = (id: string) => ideas.find(i => i.id === id);
  return (
    <TriggerDialog open={open} onOpenChange={setOpen} trigger={<Button variant="outline" size="sm">{t('merge')}</Button>}>
      <DialogForm onSubmit={event => { event.preventDefault(); void run(() => action(source, target), () => { setOpen(false); setSource(''); setTarget(''); onDone(); }); }}
        title={t('mergeTitle')} body={t('mergeBody')} pending={pending || !source || !target} cancelLabel={tc('close')} submit={t('merge')}>
        <Field id="idea-merge-source" label={t('mergeSource')}>
          <NativeSelect id="idea-merge-source" value={source} onChange={event => setSource(event.target.value)}>
            <option value="">{t('mergeChoose')}</option>
            {ideas.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}
          </NativeSelect>
        </Field>
        <Field id="idea-merge-target" label={t('mergeTarget')}>
          <NativeSelect id="idea-merge-target" value={target} onChange={event => setTarget(event.target.value)}>
            <option value="">{t('mergeChoose')}</option>
            {ideas.filter(i => i.id !== source).map(i => <option key={i.id} value={i.id}>{i.title}</option>)}
          </NativeSelect>
        </Field>
        {source && target && option(source) && option(target) && (
          <p className="text-small text-muted-foreground">{t('mergePreview', { source: option(source)!.title, target: option(target)!.title })}</p>
        )}
        <FormAlert code={failure} />
      </DialogForm>
    </TriggerDialog>
  );
}

/** Verwaltung → Ideen (Spec Umzug §4, Plan I2): Schalter, offene Vorschläge, Ideen mit Status, Texten und Zusammenlegen. */
export function AdminIdeas({ enabled, proposals, ideas, actions: scoped }: {
  enabled: boolean; proposals: ProposalView[]; ideas: IdeaView[];
  actions: { setEnabled: EnabledActions['setEnabled'] } & ProposalActions & IdeaActions;
}) {
  const t = useTranslations('ideas');
  const locale = useLocale();
  const router = useRouter();
  const bound = useScopedActions(scoped)!;
  const [notice, setNotice] = useState<string | null>(null);
  const titled = ideas.map(idea => ({ id: idea.id, title: pickIdeaText(idea.title, locale) }));
  return (
    <div className="grid gap-6">
      <Notice role="status" aria-live="polite" srOnly={!notice}>{notice}</Notice>
      <Section flush id="ideas-admin-switch" title={t('adminSwitchTitle')}>
        <ul className="grid gap-2"><SwitchRow id="ideas-enabled" label={t('adminSwitch')} checked={enabled} onChange={bound.setEnabled} /></ul>
      </Section>
      <Section flush id="ideas-admin-proposals" title={t('proposalsTitle')}>
        {proposals.length
          ? (
            <ul aria-label={t('proposalsTitle')} className="grid gap-3">
              {proposals.map(p => <ProposalItem key={p.id} proposal={p} actions={bound} notify={setNotice} onApproved={() => router.refresh()} />)}
            </ul>
          )
          : <EmptyState icon={ThumbsUp} title={t('proposalsEmpty')} body={t('proposalsEmptyBody')} />}
      </Section>
      <Section flush id="ideas-admin-list" title={t('adminListTitle')} actions={ideas.length > 1 && <MergeDialog ideas={titled} action={bound.merge} onDone={() => router.refresh()} />}>
        {ideas.length
          ? <ul aria-label={t('adminListTitle')} className="grid gap-3">{ideas.map(idea => <AdminIdeaItem key={idea.id} idea={idea} actions={bound} notify={setNotice} onSaved={() => router.refresh()} />)}</ul>
          : <EmptyState icon={Plus} title={t('adminListEmpty')} body={t('adminListEmptyBody')} />}
      </Section>
    </div>
  );
}
