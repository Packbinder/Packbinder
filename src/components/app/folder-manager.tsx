'use client';
import { Check, Pencil, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRouter } from '@/i18n/navigation';
import { ConfirmDialog } from './dialogs';
import { useErrorText } from './form-alert';
import { useScopedActions, type ScopedAction } from './scoped-action';
import { useActionForm } from './use-action-form';
import type { Totals } from './value';

// Ohne Summe: Wert, Aufteilung und Quelle je Ordner stehen auf den Ordnerkacheln der Übersicht (Spec §7.1, §8.2).
type Folder = { id: string; name: string; entries: number; totals?: Totals };
export type FolderActions = {
  create: ScopedAction<[data: FormData], object>;
  rename: ScopedAction<[id: string, data: FormData], object>;
  remove: ScopedAction<[id: string], object>;
};
// Entwürfe zeigen die Verwaltung ohne Wirkung.
const inert = async () => ({ ok: true as const, data: {} });

function FolderRow({ folder, actions: scopedActions }: { folder: Folder; actions?: FolderActions }) {
  const actions = useScopedActions(scopedActions);
  const t = useTranslations('collection');
  const tc = useTranslations('common');
  const text = useErrorText();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const { formRef: renameRef, onSubmit: onRename, pending: renamePending, failure: renameFailure } = useActionForm(`folder-rename-${folder.id}`, data => (actions ? actions.rename(folder.id, data) : inert()), () => { setEditing(false); router.refresh(); });
  const { formRef: removeRef, onSubmit: onRemove, pending: removePending, failure: removeFailure } = useActionForm(`folder-delete-${folder.id}`, () => (actions ? actions.remove(folder.id) : inert()), () => { setOpen(false); router.refresh(); });
  const inputId = `folder-name-${folder.id}`;
  const error = renameFailure && text(renameFailure.code);
  if (editing) {
    return (
      <li className="py-2.5">
        <form ref={renameRef} onSubmit={onRename} onKeyDown={e => { if (e.key === 'Escape') setEditing(false); }} className="grid gap-1.5" noValidate>
          <Label htmlFor={inputId} className="sr-only">{t('folderRenameLabel', { name: folder.name })}</Label>
          <div className="flex gap-2">
            <Input id={inputId} name="name" defaultValue={folder.name} maxLength={60} autoFocus aria-invalid={!!error || undefined} aria-describedby={error ? `${inputId}-error` : undefined} />
            <Button type="submit" size="icon" disabled={renamePending} aria-label={tc('save')}><Check aria-hidden /></Button>
            <Button type="button" size="icon" variant="quiet" onClick={() => setEditing(false)} aria-label={tc('cancel')}><X aria-hidden /></Button>
          </div>
          {error && <p id={`${inputId}-error`} role="alert" className="text-small font-normal text-destructive">{error}</p>}
        </form>
      </li>
    );
  }
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="grid min-w-0">
        <span className="truncate font-normal">{folder.name}</span>
        <span className="text-note text-muted-foreground">{t('folderEntries', { count: folder.entries })}</span>
      </div>
      <div className="flex shrink-0 gap-0.5">
        <Button variant="quiet" size="icon" className="size-9" aria-label={t('renameFolder', { name: folder.name })} onClick={() => setEditing(true)}><Pencil aria-hidden /></Button>
        <ConfirmDialog open={open} onOpenChange={setOpen} trigger={<Button variant="quiet" size="icon" className="size-9" aria-label={t('deleteFolder', { name: folder.name })}><Trash2 aria-hidden /></Button>}
          ref={removeRef} onSubmit={onRemove} pending={removePending} failure={removeFailure?.code} variant="destructive"
          title={t('folderDeleteTitle', { name: folder.name })} body={t('folderDeleteBody')} submit={tc('delete')} />
      </div>
    </li>
  );
}

/** Ordner anlegen, umbenennen und löschen (Spec §8.4); Ordner sind Filter, ein gelöschter löscht keine Posten. */
export function FolderManager({ folders, actions }: { folders: Folder[]; actions?: FolderActions }) {
  const scoped = useScopedActions(actions);
  const t = useTranslations('collection');
  const text = useErrorText();
  const router = useRouter();
  const { formRef: createRef, onSubmit: onCreate, pending: createPending, failure: createFailure } = useActionForm('folder-new', data => (scoped ? scoped.create(data) : inert()), (_data, form) => { form.reset(); router.refresh(); });
  const error = createFailure && text(createFailure.code);
  return (
    <Card className="grid gap-3 p-5">
      {folders.length ? (
        <ul className="divide-y divide-border/40">
          {folders.map(f => <FolderRow key={f.id} folder={f} actions={actions} />)}
        </ul>
      ) : <p className="text-small text-muted-foreground">{t('folderNone')}</p>}
      <form ref={createRef} onSubmit={onCreate} className="grid gap-1.5 border-t border-border/40 pt-3" noValidate>
        <Label htmlFor="folder-new">{t('folderNew')}</Label>
        <div className="flex gap-2">
          <Input id="folder-new" name="name" maxLength={60} placeholder={t('folderName')} aria-invalid={!!error || undefined} aria-describedby={error ? 'folder-new-error' : 'folder-new-hint'} />
          <Button type="submit" variant="secondary" disabled={createPending}>{t('folderCreate')}</Button>
        </div>
        {error && <p id="folder-new-error" role="alert" className="text-small font-normal text-destructive">{error}</p>}
        <p id="folder-new-hint" className="text-note text-muted-foreground">{t('folderDeleteHint')}</p>
      </form>
    </Card>
  );
}
