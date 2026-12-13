import { getTranslations, setRequestLocale } from 'next-intl/server';
import { addEntryAction, createProductAction, learnUrlAction, searchSealedAction, type AddHit } from '@/app/_lib/add-actions';
import { filterGames, gameOf, pickName } from '@/app/_lib/collection-data';
import { requirePageUser } from '@/app/_lib/session';
import { AddTabs } from '@/components/app/add-tabs';
import { FirstRun } from '@/components/app/collection-states';
import { PageHeader } from '@/components/app/page-header';
import { SealedEntryForm } from '@/components/app/sealed-entry-form';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { getItem, getSet } from '@/core/catalog/read';
import { listFolders } from '@/core/collection/commands';
import { accountCurrencies } from '@/core/pricing/currency';
import { redirect } from '@/i18n/navigation';
import { urlLearningSource } from '@/core/collection/url-learning';
import type { Locale } from '@/i18n/routing';

/**
 * Eintragen: Sealed über Suche, ohne Treffer anlegen oder aus dem Link lernen (Spec §6, §8.3, Plan M5 B3); `?game=` belegt das Spiel
 * vor, `?q=` sucht gleich (aus der Suche). `?item=` wählt das im Katalog angeklickte Produkt, neu aufgelöst wie beim Eintragen.
 */
export default async function AddSealedPage({ params, searchParams }: { params: Promise<{ locale: Locale }>; searchParams: Promise<{ game?: string | string[]; q?: string | string[]; item?: string | string[] }> }) {
  const { locale } = await params;
  const { game: gameParam, q, item: itemParam } = await searchParams;
  setRequestLocale(locale);
  const ctx = await requirePageUser(locale);
  const t = await getTranslations({ locale, namespace: 'add' });
  const games = filterGames(locale);
  if (!games.length) return (<><PageHeader title={t('title')} /><FirstRun admin={ctx.role === 'admin'} /></>);
  const folders = (await listFolders(ctx)).map(f => ({ id: f.id, name: f.name }));
  const item = typeof itemParam === 'string' ? await getItem(itemParam.slice(0, 40)) : null;
  if (item?.kind === 'card') redirect({ href: { pathname: '/add', query: { item: item.id } }, locale });
  const itemSet = item?.setId ? await getSet(item.setId) : null;
  const chosen: AddHit | undefined = item ? { id: item.id, own: false, name: pickName({ en: item.nameEn, de: item.nameDe }, locale), category: item.category, set: itemSet?.code ?? null,
    languages: item.languages?.length ? item.languages : gameOf(item.gameId)?.languages ?? [] } : undefined;
  const game = item?.gameId ?? gameParam;
  return (
    <>
      <PageHeader title={t('title')} />
      <AddTabs active="sealed" />
      {typeof itemParam === 'string' && !chosen && <div className="mb-5"><Alert variant="destructive"><AlertDescription>{t('itemMissing')}</AlertDescription></Alert></div>}
      <SealedEntryForm folders={folders} currencies={await accountCurrencies(ctx)} initialGame={games.find(g => g.id === game)?.id} initialQuery={typeof q === 'string' ? q.slice(0, 100) : undefined} initialChosen={chosen}
        games={games.map(g => ({ id: g.id, name: g.name, languages: gameOf(g.id)?.languages ?? [], linkSource: urlLearningSource(g.id)?.name ?? null }))}
        actions={{ search: searchSealedAction, create: createProductAction, learn: learnUrlAction, add: addEntryAction }} />
    </>
  );
}
