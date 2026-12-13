import { normalizeSearch } from './records';

const slug = (v: string) => normalizeSearch(v).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
/** Lesbarer Zusatz einer Set-Adresse aus dem englischen Namen, sonst dem Code; beim Auflösen zählt nur die ID davor. */
export function setAddressSuffix(set: { code: string; nameEn: string }): string { return slug(set.nameEn) || slug(set.code); }
/** Adresse eines Sets im Katalog: `<setId>-<zusatz>` (Nachtrag Katalog-Ansicht). */
export function setAddress(set: { id: string; code: string; nameEn: string }): string { const part = setAddressSuffix(set); return part ? `${set.id}-${part}` : set.id; }
