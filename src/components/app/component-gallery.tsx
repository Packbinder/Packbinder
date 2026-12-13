'use client';
import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Bar, BarChart } from 'recharts';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ChartContainer, ChartTooltipFrame } from '@/components/ui/chart';
import { ChoiceCard } from '@/components/ui/choice-card';
import { Dialog, DialogTrigger, DialogClose, DialogContent, DialogHeader, DialogFooter, DialogHeading } from '@/components/ui/dialog';
import { Disclosure } from '@/components/ui/disclosure';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Notice } from '@/components/ui/notice';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { CheckInput, RadioCard, RadioPill } from '@/components/ui/radio';
import { TileList, Tile, TableCard } from '@/components/ui/responsive-list';
import { SearchSelect } from '@/components/ui/search-select';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusNote } from '@/components/ui/status-note';
import { Switch } from '@/components/ui/switch';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableDetailRow, TableCaption } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader, Section } from './page-header';
import { Money, BasisBadge, TotalsHero } from './value';
import { Field } from './form-field';
import { EmptyState, EmptyNote, ErrorState, ListSkeleton } from './states';
import { FormAlert } from './form-alert';
import { ContrastList } from './theme-settings';
import { LinkTile } from './link-tile';
import { RowHead } from './row-head';
import { SegmentNav } from './segment-nav';
import { SortHead } from './sort-head';
import { TextLink } from './text-link';
import { QuantityStepper } from './quantity-stepper';

// Zusammengehörige Exporte werden im selben echten Beispiel gezeigt (Dialog, Tabelle usw.).
export const GALLERY_EXAMPLES = [
  { id: 'header', component: 'PageHeader, Section', states: ['default', 'long'] },
  { id: 'totals', component: 'TotalsHero', states: ['large', 'sensitive'] },
  { id: 'money', component: 'Money, BasisBadge, TotalsHero', states: ['default', 'large', 'sensitive'] },
  { id: 'button', component: 'Button', states: ['default', 'disabled'] },
  { id: 'badge', component: 'Badge', states: ['default'] },
  { id: 'card', component: 'Card', states: ['default'] },
  { id: 'alert', component: 'Alert, AlertTitle, AlertDescription', states: ['error'] },
  { id: 'notice', component: 'Notice, StatusNote', states: ['default'] },
  { id: 'fields', component: 'Field, Label, Input, NativeSelect, Textarea', states: ['default', 'error', 'disabled'] },
  { id: 'radio', component: 'HiddenRadio, RadioPill, RadioCard, CheckInput, Switch, ChoiceCard', states: ['default', 'disabled'] },
  { id: 'search', component: 'SearchSelect', states: ['default', 'empty'] },
  { id: 'dialog', component: 'Dialog, DialogTrigger, DialogClose, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription, DialogHeading', states: ['default'] },
  { id: 'popover', component: 'Popover, PopoverTrigger, PopoverContent', states: ['default'] },
  { id: 'disclosure', component: 'Disclosure', states: ['default'] },
  { id: 'table', component: 'Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableDetailRow, TableCaption, TableCard, SortHead', states: ['default', 'long'] },
  { id: 'tiles', component: 'TileList, Tile, RowHead', states: ['default', 'long'] },
  { id: 'entry', component: 'CardList', states: ['large', 'long', 'disabled'] },
  { id: 'form-error', component: 'FormAlert', states: ['error'] },
  { id: 'contrast', component: 'ContrastList', states: ['error'] },
  { id: 'empty-note', component: 'EmptyNote', states: ['empty'] },
  { id: 'states', component: 'EmptyState, ErrorState, ListSkeleton, Skeleton', states: ['empty', 'error', 'loading'] },
  { id: 'links', component: 'LinkTile, TextLink, SegmentNav', states: ['default'] },
  { id: 'quantity', component: 'QuantityStepper', states: ['default', 'disabled'] },
  { id: 'chart', component: 'ChartContainer, ChartTooltipFrame', states: ['default'] },
];
export const GALLERY_EXCEPTIONS: Record<string, string> = {
  buttonVariants: 'Klassenfunktion; Varianten stehen im Button-Beispiel.',
  badgeVariants: 'Klassenfunktion; Varianten stehen im Badge-Beispiel.',
  fieldClass: 'Gemeinsame Klassen der Eingaben, kein Baustein.',
  searchOptions: 'Reine Suchfunktion; durch SearchSelect gezeigt und separat getestet.',
  PortalContainerContext: 'Kontext für Portale in der Theme-Vorschau, keine eigene Oberfläche.',
};

/** Nur darstellende Proben, keine Server-Actions oder Änderungen am Konto. */
export function ComponentGallery({ entryExample }: { entryExample: ReactNode }) {
  const t = useTranslations('gallery');
  const [quantity, setQuantity] = useState(1);
  const [choice, setChoice] = useState('a');
  const name = t('longName');
  const label = t('sample');
  const table = <><TableCaption>{label}</TableCaption><TableHeader><TableRow><SortHead label={label} /><TableHead>{t('amount')}</TableHead></TableRow></TableHeader><TableBody><TableRow><TableCell className="whitespace-normal break-words">{name}</TableCell><TableCell><Money minor={12345678900} currency="EUR" /></TableCell></TableRow><TableDetailRow colSpan={2}>{t('description')}</TableDetailRow></TableBody></>;
  const examples = {
    totals: <div className="grid min-w-0 gap-6">{[123456789, 12345678900].map(minor => <div key={minor} data-gallery-amount={minor}><TotalsHero headingId={`gallery-total-${minor}`} total={{ currency: 'EUR', valueMinor: minor, marketMinor: minor, fallbackMinor: 0, fallbackPieces: 0, withoutValue: 0, costMinor: 100, differenceMinor: minor - 100, comparablePieces: 1, pieces: 1, priceDay: null }} /></div>)}</div>,
    header: <><PageHeader title={name} description={t('description')} /><Section title={label}>{t('description')}</Section></>,
    money: <div className="flex flex-wrap gap-4"><Money minor={12345678900} currency="EUR" /><Money minor={12345} currency="USD" sensitive /><BasisBadge basis="market" /><BasisBadge basis="purchase" /><BasisBadge basis="none" /></div>,
    button: <div className="flex flex-wrap gap-3">{(['default', 'secondary', 'outline', 'ghost', 'link', 'quiet', 'destructive'] as const).map(variant => <Button key={variant} variant={variant}>{label}</Button>)}<Button disabled>{t('disabled')}</Button></div>,
    badge: <div className="flex flex-wrap gap-3">{(['default', 'secondary', 'outline', 'accent', 'muted', 'destructive'] as const).map(variant => <Badge key={variant} variant={variant}>{label}</Badge>)}</div>,
    card: <div className="grid gap-3">{(['plain', 'outlined', 'row'] as const).map(variant => <Card key={variant} variant={variant} className="p-5">{label}</Card>)}</div>,
    alert: <Alert variant="destructive"><AlertTitle>{t('error')}</AlertTitle><AlertDescription>{t('description')}</AlertDescription></Alert>,
    notice: <><Notice>{t('description')}</Notice><StatusNote>{t('saved')}</StatusNote></>,
    fields: <div className="grid max-w-prose gap-4"><Field id="gallery-input" label={label} error={t('error')}><Input id="gallery-input" aria-invalid aria-describedby="gallery-input-error" /></Field><Label htmlFor="gallery-disabled">{t('disabled')}</Label><Input id="gallery-disabled" disabled /><Field id="gallery-select" label={label}><NativeSelect id="gallery-select"><option>{label}</option></NativeSelect></Field><Field id="gallery-text" label={label}><Textarea id="gallery-text" /></Field></div>,
    radio: <div className="grid gap-4"><RadioPill name="gallery-radio" value="a" checked={choice === 'a'} onChange={() => setChoice('a')}>{label}</RadioPill><RadioCard name="gallery-radio" value="b" checked={choice === 'b'} onChange={() => setChoice('b')} className="block">{t('description')}</RadioCard><label className="flex items-center gap-2"><CheckInput />{label}</label><Switch aria-label={label} /><Switch disabled aria-label={t('disabled')} /><ChoiceCard chosen={choice === 'b'} onClick={() => setChoice('b')}>{name}</ChoiceCard></div>,
    search: <Field id="gallery-search" label={label}><SearchSelect id="gallery-search" labelId="gallery-search-label" name="gallery-search" pinned={[]} options={[{ value: 'a', label }]} defaultValue="a" texts={{ search: t('search'), empty: t('empty'), count: t('count', { count: '{count}' }) }} /></Field>,
    dialog: <Dialog><DialogTrigger asChild><Button variant="outline">{t('openDialog')}</Button></DialogTrigger><DialogContent closeLabel={t('close')}><DialogHeader><DialogHeading title={t('dialog')} body={t('description')} /></DialogHeader><DialogFooter><DialogClose asChild><Button variant="secondary">{t('close')}</Button></DialogClose></DialogFooter></DialogContent></Dialog>,
    popover: <Popover><PopoverTrigger asChild><Button variant="outline">{t('openPopover')}</Button></PopoverTrigger><PopoverContent><p>{t('popover')}</p></PopoverContent></Popover>,
    disclosure: <Disclosure summary={label}>{t('description')}</Disclosure>,
    table: <><Table>{table}</Table><TableCard caption={label}><TableBody><TableRow><TableCell>{label}</TableCell></TableRow></TableBody></TableCard></>,
    tiles: <TileList><Tile><RowHead title={name} detail={t('description')} /><Money minor={12345678900} currency="EUR" /></Tile></TileList>,
    entry: entryExample,
    'form-error': <FormAlert code="unknown" id="gallery-form-error" />,
    contrast: <ContrastList failures={[{ mode: 'light', foreground: 'foreground', background: 'background', ratio: 1, min: 4.5 }]} />,
    'empty-note': <EmptyNote>{t('empty')}</EmptyNote>,
    states: <div className="grid gap-6"><EmptyState title={t('empty')} body={t('description')} action={<Button variant="outline">{label}</Button>} /><ErrorState title={t('error')} action={<Button variant="outline">{t('retry')}</Button>} /><ListSkeleton rows={2} /><Skeleton className="h-4 w-24" /></div>,
    links: <div className="grid gap-4"><LinkTile href="/settings/admin">{label}</LinkTile><TextLink href="/settings/admin">{label}</TextLink><SegmentNav label={label} items={[{ key: 'a', href: '/settings/admin', on: true, label }, { key: 'b', href: '/settings/account', on: false, label: t('other') }]} /></div>,
    quantity: <Field id="gallery-quantity" label={t('quantity')}><QuantityStepper id="gallery-quantity" value={quantity} onChange={setQuantity} /></Field>,
    chart: <><ChartContainer config={{ value: { label, color: 'var(--chart-1)' } }}><BarChart data={[{ value: 4 }]}><Bar dataKey="value" fill="var(--chart-1)" /></BarChart></ChartContainer><ChartTooltipFrame>{label}</ChartTooltipFrame></>,
  };
  return <div className="grid gap-10">{GALLERY_EXAMPLES.map(example => <section key={example.id} data-gallery-id={example.id} aria-labelledby={`gallery-${example.id}`} className="grid min-w-0 gap-4"><h2 id={`gallery-${example.id}`} className="text-section break-words">{t('component', { name: example.component })}</h2><p className="text-small text-muted-foreground">{example.states.map(state => t(state as 'default')).join(' · ')}</p>{examples[example.id as keyof typeof examples]}</section>)}</div>;
}
