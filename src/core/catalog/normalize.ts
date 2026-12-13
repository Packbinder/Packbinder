/** Suchnormalisierung ohne Node-Abhängigkeit (auch im Browser, Set-Suche Spec TCG-27 §2a): Unicode zerlegt, ohne Akzente, klein. */
export function normalizeSearch(value: string): string { return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase(); }
