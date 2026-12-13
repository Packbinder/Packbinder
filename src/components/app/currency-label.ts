import { useTranslations } from 'next-intl';

/** Name einer Währungswahl: „Euro (EUR)“, „US-Dollar (USD)“ oder „Euro (EUR) und US-Dollar (USD)“; unbekannte Codes bleiben Code. */
export function useCurrencyLabel(): (codes: string[]) => string {
  const t = useTranslations('currency');
  const name = (code: string) => (['EUR', 'USD'].includes(code) ? t(code as 'EUR') : code);
  return codes => (codes.length === 1 ? name(codes[0]) : t('pair', { first: name(codes[0]), second: name(codes[1]) }));
}
