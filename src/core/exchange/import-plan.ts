// Spielneutraler Plan eines Konto-Imports (Spec Umzug §2.1): ein Importer-Modul erzeugt ihn ohne Datenbank, der Kern schreibt
// ihn über den Schreibweg des Wiederherstellens (`importPlan` in import.ts). Refs verweisen nur innerhalb des Plans.
// Öffnungen (Spec Öffnen §4): ein Posten mit `status: 'opened'` trägt `ref`, sein Inhalt `openedFromRef`; der Kern bildet beides auf
// neue IDs ab und verteilt den Einstand. Ohne Angabe ist ein Posten `active` ohne Herkunft.
export type ImportFolder = { ref: string; name: string };
export type ImportOwnProduct = { ref: string; gameId: string; kind: 'card' | 'sealed'; name: string; category: string | null; languages: string[]; variants: string[] };
export type ImportEntry = {
  itemId: string | null; ownProductRef: string | null; quantity: number; language: string; variant: string | null; condition: string;
  purchaseMinor: number | null; purchaseCurrency: string; purchaseDate: string | null; folderRef: string | null; note: string;
  ref?: string; status?: 'active' | 'opened' | 'sold'; statusAt?: string | null; openedFromRef?: string | null;
};
/**
 * Zeile der Liste „Zu klären“ (Nachtrag Abgleich §2): was der Import nicht übernehmen kann, mit Grund und den Angaben aus dem Export.
 * `reason` ist ein Code des Importer-Moduls; `openedFromRef` verweist auf eine geöffnete Plan-Zeile, `itemId` auf ein schon gefundenes
 * Katalog-Objekt (wird es nicht gefunden, bleibt es leer).
 */
export type ImportPending = {
  reason: string; kind: 'card' | 'sealed'; gameId: string | null; name: string; setName: string | null; number: string | null; category: string | null;
  variant: string | null; language: string | null; condition: string | null; quantity: number; purchaseMinor: number | null; purchaseCurrency: string;
  purchaseDate: string | null; folderRef: string | null; note: string; status?: 'active' | 'opened' | 'sold'; statusAt?: string | null;
  openedFromRef?: string | null; itemId?: string | null;
};
export type ImportPlan = { folders: ImportFolder[]; ownProducts: ImportOwnProduct[]; entries: ImportEntry[]; pending?: ImportPending[] };
/** Katalog-Objekte eines Spiels mit einem Quellschlüssel (aktive Objekte, Aliase aufgelöst); `setId` nach Set-Alias-Auflösung, `number` wie im Katalog. */
export type CatalogKeyMatch = { id: string; number?: string | null; variants: string[] | null; languages: string[] | null; setId?: string | null };
/** Aktive Karte eines Sets (Zuordnung über Set und Nummer, Nachtrag Abgleich §1). */
export type CatalogSetCard = CatalogKeyMatch & { number: string | null };
