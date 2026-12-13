'use client';
import { useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeading, DialogTrigger } from '@/components/ui/dialog';
import { FormAlert } from './form-alert';

/** Dialog mit Auslöser neben dem Inhalt; ohne `open` hält er seinen Zustand selbst. */
export function TriggerDialog({ trigger, open, onOpenChange, className, children }: { trigger: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void; className?: string; children: ReactNode }) {
  const tc = useTranslations('common');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent closeLabel={tc('close')} className={className}>{children}</DialogContent>
    </Dialog>
  );
}

/** Formular im Dialog: Kopf, Inhalt, Fußzeile mit Schließen und dem Knopf `submit`. */
export function DialogForm({ title, body, submit, variant, pending, cancelLabel, children, ...form }: { title: ReactNode; body?: ReactNode; submit: ReactNode; variant?: 'default' | 'destructive'; pending: boolean; cancelLabel?: string; children?: ReactNode } & Omit<ComponentProps<'form'>, 'title' | 'className' | 'children'>) {
  const tc = useTranslations('common');
  return (
    <form className="grid gap-4" {...form}>
      <DialogHeading title={title} body={body} />
      {children}
      <DialogFooter>
        <DialogClose asChild><Button type="button" variant="outline">{cancelLabel ?? tc('cancel')}</Button></DialogClose>
        <Button type="submit" variant={variant} disabled={pending}>{submit}</Button>
      </DialogFooter>
    </form>
  );
}

/** Rückfrage mit Auslöser: Titel, Text, Fehler, Abbrechen und Bestätigen; das Senden kommt von außen (`useActionForm`, `useAdminCall`). */
export function ConfirmDialog({ trigger, open, onOpenChange, failure, ...form }: { trigger: ReactNode; open: boolean; onOpenChange: (open: boolean) => void; failure: string | null | undefined } & Omit<ComponentProps<typeof DialogForm>, 'children'>) {
  return (
    <TriggerDialog trigger={trigger} open={open} onOpenChange={onOpenChange}>
      <DialogForm {...form}><FormAlert code={failure} /></DialogForm>
    </TriggerDialog>
  );
}
