// Letzte Werte beim Eintragen (Plan M5, B3) in localStorage, je Kontokennung (`formScope`, ohne Nutzer-ID) und Art. Nur die genannten Merkmale, nie
// Passwörter oder andere Felder; beim Einsetzen bleibt nur, was zu den Auswahllisten dieses Kontos passt.
export const LAST_KEYS = ['game', 'set', 'variant', 'language', 'condition', 'quantity', 'purchasePrice', 'purchaseCurrency', 'purchaseDate', 'folderId'] as const;
export type LastKey = (typeof LAST_KEYS)[number];
export type LastValues = Partial<Record<LastKey, string>>;
export type LastOptions = { games: string[]; folders: string[]; languages: string[]; conditions: string[]; /** Kontowährungen; eine andere gemerkte Währung entfällt. */ currencies: string[] };

export function lastValuesOf(values: Record<string, unknown>): LastValues {
  const out: LastValues = {};
  for (const key of LAST_KEYS) if (typeof values[key] === 'string' && values[key] !== '') out[key] = values[key];
  return out;
}

/**
 * Kaufpreis und Währung bleiben zusammen (Gegenlesen PR #51): ein Betrag gilt nur mit einer Währung, die das Konto führt; sonst entfallen
 * beide, nie wird ein Betrag als andere Währung neu beschriftet. Ein Betrag ohne Währung stammt aus der Zeit vor den Währungen und ist EUR.
 * Für letzte Werte und gehaltene Formularentwürfe.
 */
export function keepPurchase<T extends { purchasePrice?: unknown; purchaseCurrency?: unknown }>(values: T, currencies: readonly string[]): T {
  const { purchasePrice, purchaseCurrency, ...rest } = values;
  const priced = typeof purchasePrice === 'string' && purchasePrice !== '';
  const currency = typeof purchaseCurrency === 'string' && purchaseCurrency !== '' ? purchaseCurrency : priced ? 'EUR' : undefined;
  const fits = currency !== undefined && currencies.includes(currency);
  if (priced) return (fits ? { ...rest, purchasePrice, purchaseCurrency: currency } : rest) as T;
  return { ...rest, ...(purchasePrice !== undefined && { purchasePrice }), ...(fits && { purchaseCurrency: currency }) } as T;
}

export function restoreLast(raw: string | null, options: LastOptions): LastValues {
  let parsed: unknown;
  try { parsed = raw ? JSON.parse(raw) : null; } catch { return {}; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const values = lastValuesOf(parsed as Record<string, unknown>);
  const fits: Record<LastKey, (v: string) => boolean> = {
    game: v => options.games.includes(v), folderId: v => options.folders.includes(v), language: v => options.languages.includes(v),
    condition: v => options.conditions.includes(v), quantity: v => /^[1-9]\d{0,3}$/.test(v), purchasePrice: v => /^\d{1,7}([.,]\d{1,2})?$/.test(v), purchaseCurrency: v => options.currencies.includes(v),
    purchaseDate: v => /^\d{4}-\d{2}-\d{2}$/.test(v), set: v => v.length <= 40, variant: v => v.length <= 40,
  };
  const kept = Object.fromEntries(Object.entries(values).filter(([k, v]) => k === 'purchaseCurrency' || fits[k as LastKey](v))) as LastValues;
  return keepPurchase(kept, options.currencies);
}

const storageKey = (scope: string, kind: 'card' | 'sealed') => `packbinder:last:${kind}:${scope}`;

export function readLast(scope: string, kind: 'card' | 'sealed', options: LastOptions): LastValues {
  if (!scope) return {};
  try { return restoreLast(localStorage.getItem(storageKey(scope, kind)), options); } catch { return {}; }
}

export function saveLast(scope: string, kind: 'card' | 'sealed', values: Record<string, unknown>): void {
  if (!scope) return;
  try { localStorage.setItem(storageKey(scope, kind), JSON.stringify(lastValuesOf(values))); } catch { /* Speicher voll oder gesperrt */ }
}
