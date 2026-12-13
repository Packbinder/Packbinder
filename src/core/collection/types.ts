import type { collectionEntry, collectionFolder, ownProduct } from '../db/schema/collection';
export type Entry = typeof collectionEntry.$inferSelect;
export type Folder = typeof collectionFolder.$inferSelect;
export type OwnProduct = typeof ownProduct.$inferSelect;
export type EntryInput = {
  itemId?: string | null; ownProductId?: string | null; quantity: number; language: string; variant?: string | null; condition: string;
  purchaseMinor?: number | null; /** Währung des Kaufpreises (Spec Preise §7.7); ohne Angabe die Hauptwährung des Kontos. */ purchaseCurrency?: string;
  purchaseDate?: string | null; folderId?: string | null; note?: string;
  /** Spec Grading §1: nur Karten; Firma und Note nur zusammen, Zertifikat nur mit Firma. */ gradeCompany?: string | null; gradeLabel?: string | null; gradeCert?: string | null;
};
export type EntryFilter = { gameId?: string; folderId?: string | null; kind?: 'card' | 'sealed' };
// Internal write shape: callers cannot supply provenance through EntryInput.
export type EntryWrite = EntryInput & { viaOwnProductId?: string | null; purchaseManual?: boolean;
  /** Spec Öffnen §1/§2: nur über die Öffnungs-Kommandos, nie aus EntryInput. */ status?: Entry['status']; statusAt?: string | null; openedFromEntryId?: string | null;
  /** Spec Verkaufen §1: nur über die Verkaufs-Kommandos (`sale.ts`), nie aus EntryInput. */
  saleMinor?: number | null; saleCurrency?: string | null; saleFeesMinor?: number | null; salePlatform?: string | null };
