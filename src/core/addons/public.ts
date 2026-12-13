import type { UserContext } from '../auth/types';
import type { catalogItem, catalogSet } from '../db/schema/catalog';
import type { Entry, EntryFilter, EntryInput } from '../collection/types';
import type { deleteEntry, listFolders } from '../collection/commands';
import type { createOwnProduct } from '../collection/products';
import type { collectionValue } from '../pricing/value';
import type { snapshotSeries } from '../pricing/snapshot';
import type { addonPricePoints } from './repo/data';
import type { AddonRow } from './types';
export type { Addon, AddonRow, AddonJobContext } from './types';
export type { AddonManifest } from './addon-manifest';
export type { AddonPage, AddonPageBlock } from './page-model';

// Type-only import surface. The core supplies APIs to handlers; addons cannot create one.
type Bound<F> = F extends (ctx: UserContext, ...args: infer A) => infer R ? (...args: A) => R : never;
// Spec Grading §4: Das Grading gehört nicht zum Vertrag, weder in Eingaben noch in Ergebnissen.
export type AddonEntry = Omit<Entry, 'gradeCompany' | 'gradeLabel' | 'gradeCert'>;
export type AddonEntryInput = Omit<EntryInput, 'gradeCompany' | 'gradeLabel' | 'gradeCert'>;
export type AddonApi = {
  listEntries?: (filter?: EntryFilter) => Promise<AddonEntry[]>; listFolders?: Bound<typeof listFolders>;
  addEntry?: (input: AddonEntryInput, opts?: { merge?: boolean }) => Promise<{ entry: AddonEntry; noteIgnored?: true } | { duplicateOf: AddonEntry }>;
  updateEntry?: (id: string, patch: Partial<AddonEntryInput>) => Promise<AddonEntry>; deleteEntry?: Bound<typeof deleteEntry>;
  createOwnProduct?: Bound<typeof createOwnProduct>;
  collectionValue?: Bound<typeof collectionValue>; snapshotSeries?: Bound<typeof snapshotSeries>;
  pricePoints?: () => Promise<ReturnType<typeof addonPricePoints>>;
  getItem?: (id: string) => Promise<typeof catalogItem.$inferSelect | null>;
  getSet?: (id: string) => Promise<typeof catalogSet.$inferSelect | null>;
  rows: (table: string) => {
    list(): Promise<AddonRow[]>; insert(data: AddonRow): Promise<AddonRow>;
    update(id: string, data: AddonRow): Promise<AddonRow | null>; delete(id: string): Promise<void>;
  };
  settings(): Record<string, unknown>;
  fetch(url: string, init?: RequestInit): Promise<Response>;
};
