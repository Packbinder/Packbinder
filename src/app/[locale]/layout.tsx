import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { themeCss } from '@/core/themes/format';
import { shippedThemes } from '@/core/themes/shipped';
import { pageAppearance } from '@/app/_lib/appearance';
import { privacyMode } from '@/app/_lib/privacy';
import { routing } from '@/i18n/routing';
import { atkinson, inter } from '../fonts';

export function generateStaticParams() {
  return routing.locales.map(locale => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: 'app' });
  return { title: t('name') };
}

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  // Nur geprüfte, normalisierte Werte (themeCss): die mitgelieferten Themes und das gewählte eigene Theme des Kontos.
  const look = await pageAppearance();
  const privacy = await privacyMode();
  const css = shippedThemes().map(themeCss).join('') + look.css;
  return (
    <html lang={locale} data-privacy={privacy ? '' : undefined} data-theme={look.themeId || undefined} data-mode={look.mode === 'system' ? undefined : look.mode} className={`${inter.variable} ${atkinson.variable}`}>
      <head><style dangerouslySetInnerHTML={{ __html: css }} /></head>
      <body><NextIntlClientProvider>{children}</NextIntlClientProvider></body>
    </html>
  );
}
