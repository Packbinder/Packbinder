'use client';
import { Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import type { OpeningSearchHit } from '@/app/_lib/opening-actions';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { gradeBadge } from '@/core/collection/grading';
import { FormAlert, useErrorText } from './form-alert';
import { GradeFields } from './grade-fields';
import { HitChoice, HitSearchForm, HitTraitFields } from './hit-picker';
import { currencySign, defaultTraits, lineError, lineOfHit, nextLineKey, type NamedLine, type Traits } from './opening-view-lines';
import { QuantityInput } from './quantity-stepper';
import { callAction, useScopedAction, type ScopedAction } from './scoped-action';

/** Codes einer Zeile in Text (eigener Baustein, weil Hooks nicht in der Schleife laufen). */
function LineErrorText({ code }: { code: string }) {
  return <>{useErrorText()(code)}</>;
}

/** Der Inhalt-Teil des Dialogs: Suche wie beim Hinzufügen (Karten und Sealed), mehrere Zeilen, Menge und Preis von Hand je Zeile. */
export function ContentEditor({ search, game, language, currency, lines, setLines }: {
  search: ScopedAction<[gameId: string, query: string, locale: 'de' | 'en'], OpeningSearchHit[]>; game: string; language: string; currency: string;
  lines: NamedLine[]; setLines: (next: NamedLine[]) => void;
}) {
  const t = useTranslations('collection');
  const ta = useTranslations('add');
  const tc = useTranslations('condition');
  const locale = useLocale() as 'de' | 'en';
  const run = useScopedAction(search);
  const [chosen, setChosen] = useState<OpeningSearchHit | null>(null);
  const [traits, setTraits] = useState<Traits>({ language: '', condition: 'sealed', variant: null });
  const [hits, setHits] = useState<OpeningSearchHit[] | null>(null);
  const [sideFailure, setSideFailure] = useState<string | null>(null);
  async function runSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get('query') ?? '').trim();
    if (!q || !game) { setHits(null); return; }
    setSideFailure(null);
    await callAction(() => run(game, q, locale), setHits, setSideFailure);
  }
  function choose(hit: OpeningSearchHit) { setChosen(hit); setTraits(defaultTraits(hit, language)); }
  function addChosen() {
    if (!chosen) return;
    setLines([...lines, lineOfHit(nextLineKey(lines, `${chosen.own ? 'own:' : ''}${chosen.id}`), chosen, traits)]);
    setChosen(null); setHits(null);
  }
  const patchLine = (key: string, patch: Partial<NamedLine>) => setLines(lines.map(l => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <div className="grid content-start gap-4">
      <HitSearchForm id="o-query" onSubmit={runSearch} submit={t('contentSearch')} />
      {hits && hits.length > 0 && (
        <ul className="grid gap-2" aria-label={ta('hits', { count: hits.length })}>
          {hits.map(h => (
            <li key={`${h.kind}:${h.id}`}>
              <HitChoice chosen={chosen?.id === h.id} own={h.own} title={h.name} onClick={() => choose(h)}
                meta={[h.kind === 'card' ? t('contentKindCard') : h.category, [h.set, h.number].filter(Boolean).join(' '), h.languages.map(l => l.toUpperCase()).join(' ')].filter(Boolean).join(', ')} />
            </li>
          ))}
        </ul>
      )}
      {hits && hits.length === 0 && <p className="text-small text-muted-foreground">{ta('noHitsBody')}</p>}
      {chosen && (
        <Card variant="outlined" className="grid gap-2 p-5">
          <p className="text-small font-normal">{ta('chosenProduct', { name: chosen.name })}</p>
          <div className={cn('grid gap-3', chosen.kind === 'card' ? 'grid-cols-3' : 'grid-cols-2')}>
            <HitTraitFields hit={chosen} traits={traits} onChange={setTraits} idOf={field => `o-${field}`} />
          </div>
          {chosen.kind === 'card' && <GradeFields idOf={field => `o-${field}`} values={traits} onChange={patch => setTraits({ ...traits, ...patch })} />}
          <Button type="button" variant="secondary" onClick={addChosen}>{t('contentAdd')}</Button>
        </Card>
      )}
      <FormAlert code={sideFailure} />
      {lines.length > 0 && (
        <div className="grid gap-2">
          <p className="text-small font-normal">{t('contentLines')}</p>
          <ul className="grid gap-2">
            {lines.map(line => {
              const error = lineError(line);
              return (
                <Card variant="row" as="li" key={line.key} className="grid gap-1.5 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="grid min-w-0 gap-0.5">
                      <span className="text-small font-normal wrap-anywhere">{line.name}</span>
                      <span className="text-note text-muted-foreground">{[line.variantLabel, line.language.toUpperCase(), tc(line.condition as 'NM'), line.gradeCompany && line.gradeLabel && gradeBadge(line.gradeCompany, line.gradeLabel)].filter(Boolean).join(', ')}</span>
                    </span>
                    <Button type="button" variant="quiet" size="icon-sm" aria-label={t('contentRemove', { name: line.name })}
                      onClick={() => setLines(lines.filter(l => l.key !== line.key))}><Trash2 aria-hidden /></Button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Label className="grid gap-1.5 text-note font-normal text-muted-foreground">
                      {ta('quantity')}
                      <QuantityInput value={line.quantity} aria-invalid={error === 'INVALID_QUANTITY' || undefined} onChange={quantity => patchLine(line.key, { quantity })} />
                    </Label>
                    <Label className="grid gap-1.5 text-note font-normal text-muted-foreground">
                      {t('contentPriceIn', { currency: currencySign(currency) })}
                      <Input inputMode="decimal" value={line.priceText} placeholder={ta('pricePlaceholder')} aria-invalid={error === 'INVALID_PRICE' || undefined}
                        onChange={e => patchLine(line.key, { priceText: e.target.value })}
                        className="tabular-nums" />
                    </Label>
                  </div>
                  {error && <p className="text-small font-normal text-destructive" role="alert"><LineErrorText code={error} /></p>}
                </Card>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
