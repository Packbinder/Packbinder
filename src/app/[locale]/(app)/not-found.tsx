'use client';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/app/page-header';
import { ErrorState } from '@/components/app/states';
import { TextLink } from '@/components/app/text-link';

export default function NotFound() {
  const t = useTranslations('notFound');
  return <><PageHeader title={404} /><ErrorState title={t('title')} body={t('body')} action={<TextLink href="/">{t('back')}</TextLink>} /></>;
}
