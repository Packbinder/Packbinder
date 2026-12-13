import { Layers } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { addEntryAction, listSetsAction, lookupCardAction } from '@/app/_lib/add-actions';
import { filterGames, gameOf } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { AddTabs } from '@/components/app/add-tabs';
import { CardEntryForm } from '@/components/app/card-entry-form';
import { FirstRun } from '@/components/app/collection-states';
import { PageHeader } from '@/components/app/page-header';
import { EmptyState } from '@/components/app/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { getItem, getSet, listSets } from '@/core/catalog/read';
import { redirect } from '@/i18n/navigation';
import { listFolders } from '@/core/collection/commands';
import { accountCurrencies } from '@/core/pricing/currency';
import type { Locale } from '@/i18n/routing';

/**
 * Eintragen: Karte über Set und Nummer (Spec §8.3, Plan M5 B3); `?game=` belegt das Spiel vor (leerer Bestand einer Spiel-Ansicht),
 * mit `&set=&number=` die Karte (Suche). `?item=` ist die Objekt-ID aus dem Katalog: der Server löst sie erneut auf (Alias, aktiv,
 * Spiel eingeschaltet); ein Produkt führt zu „Produkt“, ein unbekanntes Objekt zeigt einen Hinweis (Nachtrag Katalog-Ansicht).
 */
export default async function AddPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<{ game?: string | string[]; set?: string | string[]; number?: string | string[]; item?: string | string[] }> }) {
  const { locale } = await params;
  const { game: gameParam, set: setParam, number: numberParam, item: itemParam } = await searchParams;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'add' });
  const tabs = <AddTabs active="card" />;
  if (!filterGames(locale).length) return (<><PageHeader title={t('title')} /><FirstRun admin={ctx.role === 'admin'} /></>);
  const games = filterGames(locale, 'card');
  if (!games.length) return (<><PageHeader title={t('title')} />{tabs}<EmptyState icon={Layers} title={t('noCardGames')} /></>);
  const item = typeof itemParam === 'string' ? await getItem(itemParam.slice(0, 40)) : null;
  if (item?.kind === 'sealed') redirect({ href: { pathname: '/add/sealed', query: { item: item.id } }, locale });
  const itemSet = item?.setId ? await getSet(item.setId) : null;
  const picked = item && itemSet ? { game: item.gameId, set: itemSet.code, number: item.number ?? item.numberKey ?? '' } : null;
  const game = picked?.game ?? gameParam; const set = picked?.set ?? setParam; const number = picked?.number ?? numberParam;
  const initialGame = games.find(g => g.id === game)?.id;
  const sets = (await listSets(initialGame ?? games[0].id)).map(s => ({ code: s.code, name: locale === 'de' ? s.nameDe ?? s.nameEn : s.nameEn }));
  const folders = (await listFolders(ctx)).map(f => ({ id: f.id, name: f.name }));
  return (
    <>
      <PageHeader title={t('title')} />
      {tabs}
      {typeof itemParam === 'string' && !picked && <div className="mb-5"><Alert variant="destructive"><AlertDescription>{t('itemMissing')}</AlertDescription></Alert></div>}
      <CardEntryForm games={games.map(g => ({ id: g.id, name: g.name }))} languages={Object.fromEntries(games.map(g => [g.id, gameOf(g.id)?.languages ?? []]))}
        initialSets={sets} folders={folders} currencies={await accountCurrencies(ctx)} initialGame={initialGame}
        initialCard={initialGame && typeof set === 'string' && typeof number === 'string' ? { set: set.slice(0, 40), number: number.slice(0, 40) } : undefined} actions={{ lookup: lookupCardAction, sets: listSetsAction, add: addEntryAction }} />
    </>
  );
}
