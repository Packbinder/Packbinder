import { Plus, Search, SearchX } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { ComponentProps } from 'react';
import { filterGames } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { LinkTile } from '@/components/app/link-tile';
import { PageHeader, Section } from '@/components/app/page-header';
import { EmptyState } from '@/components/app/states';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { setAddress } from '@/core/catalog/set-address';
import { searchCatalogAndOwn, searchOwnEntries, type SearchHit } from '@/core/collection/repo/list';
import { getPathname, Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

type Href = ComponentProps<typeof Link>['href'];
const MIN_CATALOG = 2;
const PER_GAME = 20;

/**
 * Suche (Spec §8.1, Entscheid Orchestrator 23.10.2026): zuerst der eigene Bestand (Name, Set, Nummer), darunter Treffer aus dem
 * Katalog der eingeschalteten Spiele mit „Hinzufügen“; der Name führt auf die Katalogseite. Nur Lesen über die Kern-Funktionen des Kontos; kein Netzabruf.
 */
export default async function SearchPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<{ q?: string | string[] }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'search' });
  const ta = await getTranslations({ locale, namespace: 'add' });
  const raw = (await searchParams).q;
  const q = (typeof raw === 'string' ? raw : '').trim().slice(0, 100);
  const games = filterGames(locale);
  const gameName = new Map(games.map(g => [g.id, g.name]));
  const pick = (name: { en: string; de: string | null }) => (locale === 'de' ? name.de ?? name.en : name.en);
  const own = q ? await searchOwnEntries(ctx, q) : [];
  const catalog: { game: { id: string; name: string }; hits: SearchHit[] }[] = [];
  if (q.length >= MIN_CATALOG) {
    for (const game of games) {
      const kinds = game.kind === 'full' ? ['card', 'sealed'] as const : ['sealed'] as const;
      const hits: SearchHit[] = [];
      for (const kind of kinds) hits.push(...(await searchCatalogAndOwn(ctx, { gameId: game.id, query: q, kind })).filter(hit => !hit.own));
      if (hits.length) catalog.push({ game, hits: hits.slice(0, PER_GAME) });
    }
  }
  const addHref = (hit: SearchHit): Href => hit.kind === 'card'
    ? { pathname: '/add', query: { game: hit.gameId, set: hit.set?.code ?? '', number: hit.number ?? '' } }
    : { pathname: '/add/sealed', query: { game: hit.gameId, q: hit.name.en } };
  // Katalogtreffer öffnen die Set- bzw. Produktseite, auf den Treffer gefiltert und hervorgehoben (Nachtrag Katalog-Ansicht).
  const catalogHref = (hit: SearchHit): Href => hit.kind === 'card' && hit.set
    ? { pathname: '/catalog/[game]/set/[set]', params: { game: hit.gameId, set: setAddress(hit.set) }, query: { q: pick(hit.name) } }
    : { pathname: '/catalog/[game]/sealed', params: { game: hit.gameId }, query: { q: pick(hit.name) } };
  const listHref = (gameId: string, kind: 'card' | 'sealed'): Href => ({ pathname: kind === 'card' ? '/collection/[game]/cards' : '/collection/[game]/sealed', params: { game: gameId } });
  const detail = (gameId: string, kind: 'card' | 'sealed', set: { code: string } | null, number: string | null) =>
    [gameName.get(gameId) ?? gameId, ta(kind), [set?.code, number].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  return (
    <>
      <PageHeader title={t('title')} description={q ? t('resultsFor', { q }) : undefined} />
      <form role="search" aria-label={t('label')} action={getPathname({ href: '/search', locale })} method="get" className="mb-2 flex max-w-xl gap-2">
        <Input type="search" name="q" defaultValue={q} maxLength={100} autoComplete="off" enterKeyHint="search" aria-label={t('label')} placeholder={t('placeholder')} />
        <Button type="submit" variant="secondary">{t('submit')}</Button>
      </form>
      {!q ? <EmptyState icon={Search} title={t('emptyTitle')} body={t('emptyBody')} className="mt-6" /> : (
        <>
          <Section id="own" title={t('own')}>
            {own.length ? (
              <ul aria-labelledby="own" className="grid gap-2">
                {own.map(hit => (
                  <li key={hit.id}>
                    <LinkTile href={listHref(hit.gameId, hit.kind)} hover="tint" className="flex items-center justify-between gap-3 p-3">
                      <span className="grid min-w-0 gap-0.5">
                        <span className="font-normal wrap-anywhere">{pick(hit.name)}</span>
                        <span className="text-small text-muted-foreground wrap-anywhere">{detail(hit.gameId, hit.kind, hit.set, hit.number)}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {hit.own && <Badge variant="outline">{t('ownProduct')}</Badge>}
                        <span className="text-small tabular-nums">{t('quantity', { count: hit.quantity })}</span>
                      </span>
                    </LinkTile>
                  </li>
                ))}
              </ul>
            ) : <p className="text-small text-muted-foreground">{t('ownEmpty')}</p>}
          </Section>
          <Section id="catalog" title={t('catalog')} description={q.length < MIN_CATALOG ? t('catalogShort') : undefined}>
            {q.length >= MIN_CATALOG && (catalog.length ? catalog.map(({ game, hits }) => (
              <div key={game.id} className="grid gap-2">
                <h3 className="text-small font-semibold text-muted-foreground">{game.name}</h3>
                <ul aria-label={t('catalogIn', { game: game.name })} className="grid gap-2">
                  {hits.map(hit => (
                    <Card as="li" variant="row" key={hit.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                      <Link href={catalogHref(hit)} className="grid min-w-0 gap-0.5 rounded-md outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring">
                        <span className="font-normal">{pick(hit.name)}</span>
                        <span className="text-small text-muted-foreground">{detail(hit.gameId, hit.kind, hit.set, hit.number)}</span>
                      </Link>
                      <Button asChild variant="outline" size="sm">
                        <Link href={addHref(hit)} aria-label={t('addLabel', { name: pick(hit.name) })}><Plus aria-hidden />{t('add')}</Link>
                      </Button>
                    </Card>
                  ))}
                </ul>
              </div>
            )) : <EmptyState icon={SearchX} title={t('catalogEmpty')} />)}
          </Section>
        </>
      )}
    </>
  );
}
