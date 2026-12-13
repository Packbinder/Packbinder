'use client';
import { useTranslations } from 'next-intl';
import { useId, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { NativeSelect } from '@/components/ui/native-select';
import { SearchSelect } from '@/components/ui/search-select';
import { CheckInput } from '@/components/ui/radio';
import { useRouter } from '@/i18n/navigation';
import { ARCHIVE_PARAM, type ListView } from './archive-view';
import { Field, SelectField } from './form-field';
import { cn } from '@/lib/utils';

type Option = { id: string; name: string };
type Push = ReturnType<typeof useRouter>['push'];

/**
 * Filter der Listen (Spec §8.4). Die Wahl eines Spiels wechselt zur Adresse der Spiel-Ansicht; Ordner und Sortierung
 * stehen in der Abfrage. Angewendet wird erst mit dem Knopf, damit Pfeiltasten in der Auswahl nicht wegnavigieren.
 */
export function FilterBar({ games, folders, game, folder = '', sort = 'value', paths, query = {}, view = 'active', setSort = false, gradedFilter = false, graded = false, sets = [], set = '' }: {
  games: Option[]; folders: Option[]; game: string | null; folder?: string; sort?: string;
  paths: { all: string; game: string }; query?: Record<string, string>; /** Ansicht „Archiv“ statt aktiv (Spec Öffnen §5), auch nur geöffnet oder verkauft. */
  view?: ListView; /** Sortierung „nach Set“ mit Set-Köpfen anbieten (Karten, Spec Set-Fortschritt A2). */ setSort?: boolean;
  /** „Nur gegradet“ anbieten (Karten, Spec Grading §3) und der gewählte Stand. */ gradedFilter?: boolean; graded?: boolean;
  /** Sets mit eigenen Posten für den Set-Filter (Karten, Spec Karten §1) und das gewählte; ohne Sets keine Auswahl. */ sets?: Option[]; set?: string;
}) {
  const t = useTranslations('collection'); const tc = useTranslations('catalog');
  const router = useRouter();
  const id = useId();
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '');
    const q = { ...query, ...(value('folder') ? { folder: value('folder') } : {}), ...(value('sort') !== 'value' ? { sort: value('sort') } : {}),
      ...(value('view') in ARCHIVE_PARAM ? { archiv: ARCHIVE_PARAM[value('view') as keyof typeof ARCHIVE_PARAM] } : {}), ...(value('graded') ? { gegradet: '1' } : {}),
      ...(value('set') ? { set: value('set') } : {}) };
    const target = value('game')
      ? { pathname: paths.game, params: { game: value('game') }, query: q }
      : { pathname: paths.all, query: q };
    router.push(target as Parameters<Push>[0]);
  }
  const sorts = [
    { value: 'value', label: t('sortValue') }, { value: 'difference', label: t('sortDifference') }, { value: 'name', label: t('sortName') }, { value: 'number', label: t('sortNumber') },
    ...(setSort ? [{ value: 'set', label: t('sortSet') }] : []),
  ];
  const views = [{ value: 'active', label: t('viewActive') }, { value: 'archive', label: t('archiveTab') }, { value: 'opened', label: t('viewOpened') }, { value: 'sold', label: t('viewSold') }, { value: 'ordered', label: t('viewOrdered') }];
  // Am Handy ist der Filter eingeklappt; was gerade gilt, bleibt auf der Kopfzeile lesbar.
  const active = [games.find(g => g.id === game)?.name, folder === 'none' ? t('noFolder') : folders.find(f => f.id === folder)?.name,
    sets.find(s => s.id === set)?.name, sort !== 'value' ? sorts.find(o => o.value === sort)?.label : null, view !== 'active' ? views.find(o => o.value === view)?.label : null,
    graded ? t('gradedOnly') : null].filter(Boolean);
  return (
    <Disclosure openFromMd className="mb-4" summary={<>{t('filterLabel')}{active.length > 0 && <span className="font-normal text-muted-foreground">: {active.join(', ')}</span>}</>}>
    {/* Die Auswahl folgt der Adresse: Ein Wechsel (auch Browser-Zurück) setzt das Formular mit den neuen Werten neu auf. */}
    <form key={`${game ?? ''}|${folder}|${sort}|${view}|${graded}|${set}`} onSubmit={apply} aria-label={t('filterLabel')}
      className={cn('mt-2 grid grid-cols-2 items-end gap-3 md:mt-0', sets.length ? 'md:grid-cols-7' : 'md:grid-cols-6')}>
      <Field id={`${id}-game`} label={t('filterGame')} className="col-span-2 md:col-span-1">
        <NativeSelect id={`${id}-game`} name="game" defaultValue={game ?? ''}>
          <option value="">{t('allGames')}</option>
          {games.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </NativeSelect>
      </Field>
      <Field id={`${id}-folder`} label={t('filterFolder')}>
        <NativeSelect id={`${id}-folder`} name="folder" defaultValue={folder}>
          <option value="">{t('allFolders')}</option>
          <option value="none">{t('noFolder')}</option>
          {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        </NativeSelect>
      </Field>
      {/* Set-Namen sind lang: das Feld bekommt zwei Spalten, die Leiste wird zweizeilig (Reihenfolge wie beim Tabben). */}
      {sets.length > 0 && (
        <Field id={`${id}-set`} label={t('filterSet')} className="col-span-2 md:col-span-1">
          {/* Set-Auswahl mit Suche (Spec TCG-27 §2a). */}
          <SearchSelect id={`${id}-set`} labelId={`${id}-set-label`} name="set" defaultValue={set} pinned={[{ value: '', label: t('allSets') }]} options={sets.map(s => ({ value: s.id, label: s.name }))}
            texts={{ search: tc('setPickSearch'), empty: tc('setPickEmpty'), count: tc('setPickCount', { count: '{count}' }) }} />
        </Field>
      )}
      <SelectField id={`${id}-sort`} label={t('sort')} name="sort" defaultValue={sort} options={sorts} />
      <SelectField id={`${id}-view`} label={t('viewLabel')} name="view" defaultValue={view} options={views} />
      <Button type="submit" variant="secondary" className="col-span-2 h-11 px-2 md:col-span-1">{t('applyFilter')}</Button>
      {gradedFilter && (
        <label className={cn('col-span-2 flex items-center gap-2 text-small', 'md:col-span-1')}>
          <CheckInput name="graded" value="1" defaultChecked={graded} />
          {t('gradedOnly')}
        </label>
      )}
    </form>
    </Disclosure>
  );
}
