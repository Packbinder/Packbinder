import { Gamepad2, PackageOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { archiveHref } from './archive-view';
import { EmptyState } from './states';

/** Erststart: noch kein Spiel eingeschaltet; der Admin bekommt den Weg zu den Einstellungen. */
export function FirstRun({ admin }: { admin: boolean }) {
  const t = useTranslations('empty');
  return (
    <EmptyState icon={Gamepad2} title={t('firstRunTitle')} body={admin ? t('firstRunAdminBody') : t('firstRunBody')}
      action={admin && <Button asChild><Link href="/settings/admin">{t('toAdmin')}</Link></Button>} />
  );
}

/**
 * Noch kein Posten im Bestand (Rückmeldung Oliver 23.10.2026): je Art eine Aktion, die direkt auf den passenden Teil von
 * Eintragen führt; in der Spiel-Ansicht mit dem Spiel vorbelegt. Karten nur, wenn die Ansicht Karten kennt.
 */
export function NothingYet({ kinds = ['card', 'sealed'], game }: { kinds?: ('card' | 'sealed')[]; game?: string }) {
  const t = useTranslations('collection');
  const te = useTranslations('empty');
  const query = game ? { game } : {};
  return (
    <EmptyState icon={PackageOpen} title={t('emptyTitle')} body={t(kinds.length === 2 ? 'emptyBody' : kinds[0] === 'card' ? 'emptyBodyCards' : 'emptyBodySealed')}
      action={<>
        {kinds.includes('card') && <Button asChild><Link href={{ pathname: '/add', query }}>{te('addCard')}</Link></Button>}
        {kinds.includes('sealed') && <Button asChild variant={kinds.length === 2 ? 'outline' : 'default'}><Link href={{ pathname: '/add/sealed', query }}>{te('addSealed')}</Link></Button>}
      </>} />
  );
}

/** Einstieg ins Archiv (Spec Öffnen §5): geöffnete und verkaufte Posten, auch wenn kein aktiver Posten mehr da ist; je Art der Liste. */
export function ArchiveLink({ game, label, kind = 'sealed' }: { game?: string; label: string; kind?: 'card' | 'sealed' }) {
  return (
    <Link href={archiveHref(kind, game)}
      className="mt-2 inline-block text-small text-muted-foreground underline-offset-4 outline-none pointer-coarse:inline-flex pointer-coarse:min-h-[44px] pointer-coarse:items-center hover:underline focus-visible:ring-[3px] focus-visible:ring-ring">
      {label}
    </Link>
  );
}
