'use client';
import { cn } from '@/lib/utils';
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ComponentProps } from 'react';
import { removeWishAction, updateWishAction } from '@/app/_lib/wishlist-actions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TableCard, Tile, TileList } from '@/components/ui/responsive-list';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { Link, useRouter } from '@/i18n/navigation';
import { DialogForm, TriggerDialog } from './dialogs';
import { minorToInput, PriceInput } from './entry-save';
import { FormAlert, useFieldErrors } from './form-alert';
import { Field, SelectField } from './form-field';
import { ItemThumb } from './item-image';
import { callAction, useScopedAction } from './scoped-action';
import { useActionForm } from './use-action-form';
import { MaybeMoney, Money } from './value';

type Href = ComponentProps<typeof Link>['href'];
type Option = { value: string; label: string };
export type WishlistRowView = {
  id: string; name: string; kind: 'card' | 'sealed'; detail: string; image: string | null; imageLarge: string | null; alt: string; note: string | null;
  variant: string; variantLabel: string | null; language: string; languageLabel: string | null; variants: Option[]; languages: Option[];
  /** Je Kontowährung der Preis oder `null`; `variant`: die Variante, die bei „egal“ den niedrigsten Preis stellt. */
  prices: { currency: string; minor: number | null; variant: string | null }[];
  owned: boolean; addHref: Href; offersHref: string | null;
  /** Zielpreis (Spec Preis-Hinweise §2); `priceMinor` in seiner Währung, ohne Preis `null`. */
  target: { minor: number; currency: string; priceMinor: number | null; reached: boolean } | null;
  /** Wahl fürs Formular: Kontowährungen, dazu die gespeicherte; die erste ist die Vorbelegung. */ targetCurrencies: string[];
  /** `false` bei Hobby: keine Preise fremder Objekte, das Eingabefeld sagt, dass der Hinweis ausbleibt. */ catalogPrices: boolean;
};

function EditWish({ row }: { row: WishlistRowView }) {
  const t = useTranslations('wishlist');
  const tc = useTranslations('common');
  const locale = useLocale();
  const save = useScopedAction(updateWishAction);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { formRef, onSubmit, pending, failure } = useActionForm(`wish-${row.id}`, data => save(row.id, data), () => { setOpen(false); router.refresh(); });
  const id = (name: string) => `wish-${name}-${row.id}`;
  const { error, invalid } = useFieldErrors(failure, id);
  return (
    <TriggerDialog open={open} onOpenChange={setOpen} trigger={<Button type="button" variant="quiet" size="icon-sm" aria-label={t('edit', { name: row.name })}><Pencil aria-hidden /></Button>}>
      <DialogForm ref={formRef} onSubmit={onSubmit} noValidate title={t('editTitle', { name: row.name })} body={t('editBody')} pending={pending} submit={tc('save')}>
        <FormAlert code={failure && !failure.field ? failure.code : null} />
        {row.kind === 'card' && <SelectField id={id('variant')} name="variant" label={t('variant')} defaultValue={row.variant} options={[{ value: '', label: t('any') }, ...row.variants]} error={error('variant')} {...invalid('variant')} />}
        <SelectField id={id('language')} name="language" label={t('language')} defaultValue={row.language} options={[{ value: '', label: t('any') }, ...row.languages]} error={error('language')} {...invalid('language')} />
        <Field id={id('note')} label={t('note')} hint={t('noteHint')} error={error('note')}><Textarea compact id={id('note')} name="note" defaultValue={row.note ?? ''} {...invalid('note')} /></Field>
        <Field id={id('targetPrice')} label={t('target')} hint={row.catalogPrices ? t('targetHint') : t('targetHintHobby')} error={error('targetPrice')}>
          <PriceInput id={id('targetPrice')} name="targetPrice" defaultValue={minorToInput(row.target?.minor ?? null, locale)} {...invalid('targetPrice')}
            currencyId={id('targetCurrency')} currencyName="targetCurrency" currencyLabel={t('targetCurrency')} currencies={row.targetCurrencies} defaultCurrency={row.target?.currency ?? row.targetCurrencies[0]} />
        </Field>
      </DialogForm>
    </TriggerDialog>
  );
}

function RowActions({ row }: { row: WishlistRowView }) {
  const t = useTranslations('wishlist');
  const remove = useScopedAction(removeWishAction);
  const router = useRouter();
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <span className="grid justify-items-end gap-1">
      <span className="flex items-center justify-end gap-1 pointer-coarse:flex-wrap">
      {/* Entfernen fragt nicht nach: darum nicht neben Ändern und auf Touch mit Abstand. */}
      <Button type="button" variant="quiet" size="icon-sm" className="pointer-coarse:mr-3" aria-label={t('remove', { name: row.name })} onClick={() => callAction(() => remove(row.id), () => router.refresh(), setFailure)}><Trash2 aria-hidden /></Button>
      {row.offersHref && (
        <Button asChild variant="quiet" size="icon-sm">
          <a href={row.offersHref} target="_blank" rel="noopener noreferrer" aria-label={t('offers', { name: row.name })}><ExternalLink aria-hidden /></a>
        </Button>
      )}
      <EditWish row={row} />
      <Button asChild variant="outline" size="sm"><Link prefetch={false} href={row.addHref} aria-label={t('addLabel', { name: row.name })}><Plus aria-hidden />{t('add')}</Link></Button>
      </span>
      <FormAlert code={failure} />
    </span>
  );
}

function Traits({ row }: { row: WishlistRowView }) {
  const t = useTranslations('wishlist');
  return (
    <span className="flex flex-wrap items-center gap-1 text-note text-muted-foreground">
      {row.kind === 'card' && <Badge variant="outline">{row.variantLabel ?? t('anyVariant')}</Badge>}
      {row.languageLabel && <Badge variant="outline">{row.languageLabel}</Badge>}
      {row.owned && <Badge variant="secondary">{t('owned')}</Badge>}
    </span>
  );
}

/** Zeilenpreis je Kontowährung; „kein Wert“ statt 0, bei „egal“ mit der Variante des niedrigsten Preises. */
function Prices({ row, className }: { row: WishlistRowView; className?: string }) {
  const t = useTranslations('wishlist');
  return (
    <span className={cn('text-body', className)}>
      {row.prices.map(p => (
        <span key={p.currency} className="block whitespace-nowrap">
          <MaybeMoney minor={p.minor} currency={p.currency} className={p.minor === null ? 'font-normal' : 'font-semibold'} />
          {p.variant && <span className="text-note text-muted-foreground">{` ${t('lowestVariant', { variant: p.variant })}`}</span>}
        </span>
      ))}
    </span>
  );
}

/** Zielpreis der Zeile: Marke bei „erreicht“; den Preis nennt sie selbst, wenn die Spalte diese Währung nicht zeigt. Eine Bewegung, keine Empfehlung. */
function Target({ row }: { row: WishlistRowView }) {
  const t = useTranslations('wishlist');
  if (!row.target) return null;
  const { minor, currency, priceMinor, reached } = row.target;
  return (
    <span className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 text-note text-muted-foreground">
      {reached && <Badge variant="secondary">{t('targetReached')}</Badge>}
      <span>{t('targetValue')} <Money minor={minor} currency={currency} /></span>
      {priceMinor !== null && !row.prices.some(p => p.currency === currency) && <span>· <Money minor={priceMinor} currency={currency} /></span>}
    </span>
  );
}

/** Zeilen der Wunschliste: am Handy Kacheln, ab 768 px Tabelle. */
export function WishlistList({ rows, caption }: { rows: WishlistRowView[]; caption: string }) {
  const t = useTranslations('wishlist');
  return (
    <>
      <TileList aria-label={caption}>
        {rows.map(r => (
          <Tile key={r.id}>
            <div className="flex items-start gap-3">
              <ItemThumb small={r.image} large={r.imageLarge} alt={r.alt} kind={r.kind} />
              <div className="grid min-w-0 flex-1 gap-1">
                <h3 className="font-semibold">{r.name}</h3>
                <p className="text-note text-muted-foreground">{r.detail}</p>
                <Traits row={r} />
                {r.note && <p className="text-note text-muted-foreground">{r.note}</p>}
              </div>
            </div>
            <div className="flex items-end justify-between gap-2 border-t border-border/40 pt-2 text-small"><span><Prices row={r} /><Target row={r} /></span><RowActions row={r} /></div>
          </Tile>
        ))}
      </TileList>
      <TableCard caption={caption}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('colName')}</TableHead><TableHead>{t('colTraits')}</TableHead><TableHead>{t('note')}</TableHead>
            <TableHead className="text-right">{t('colPrice')}</TableHead><TableHead className="sr-only">{t('colActions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(r => (
            <TableRow key={r.id}>
              <TableCell className="whitespace-normal">
                <span className="flex min-w-40 items-center gap-3">
                  <ItemThumb small={r.image} large={r.imageLarge} alt={r.alt} kind={r.kind} />
                  <span className="grid min-w-0 gap-0.5 wrap-anywhere"><span className="text-body">{r.name}</span><span className="text-note text-muted-foreground">{r.detail}</span></span>
                </span>
              </TableCell>
              <TableCell className="whitespace-normal"><Traits row={r} /></TableCell>
              <TableCell className="whitespace-normal text-note text-muted-foreground">{r.note}</TableCell>
              <TableCell className="text-right"><Prices row={r} /><Target row={r} /></TableCell>
              <TableCell><RowActions row={r} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableCard>
    </>
  );
}
