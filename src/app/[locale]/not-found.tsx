import { getLocale } from 'next-intl/server';
import { sessionUser } from '@/app/_lib/session';
import AppLayout from './(app)/layout';
import NotFoundContent from './(app)/not-found';
import PublicLayout from './(public)/layout';

export default async function NotFound() {
  const content = <NotFoundContent />;
  // Kontoinhalt und App-Rahmen erst nach erfolgreicher Sitzungsprüfung laden.
  if (!await sessionUser()) return <PublicLayout>{content}</PublicLayout>;
  return <AppLayout params={Promise.resolve({ locale: await getLocale() })}>{content}</AppLayout>;
}
