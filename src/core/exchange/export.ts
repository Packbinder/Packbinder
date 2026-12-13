import { ulid } from 'ulidx';
import type { UserContext } from '../auth/types';
import { collectionTransaction } from '../collection/commands';
import { exchangeData, itemDescriptor, setDescriptor, packageVersions } from './repo/data';
import { parseExport, type CollectionExport } from './format';
import { exportThemes } from '../themes/themes';
import { exportIdeas } from '../ideas/ideas';
import { photoRows } from '../collection/repo/photos';
import { exchangeWishes } from '../collection/repo/wishlist';
import { exportPriceAlerts } from '../pricing/alerts';
import { exportMonthlyReport } from '../pricing/monthly-report';
import { exportValueRules } from '../pricing/value-rules';
export async function exportCollection(ctx: UserContext): Promise<CollectionExport> {
  return collectionTransaction(ctx, scoped => {
    const raw = exchangeData(scoped);
    // viaOwnProductId can refer to another account's public product; never export that private row.
    const ownIds = new Set(raw.ownProducts.map(p => p.id));
    const ids = new Set([...raw.entries.flatMap(e => e.itemId ? [e.itemId] : []), ...raw.ownProducts.flatMap(p => p.promotedItemId ? [p.promotedItemId] : []),
      ...raw.pending.flatMap(p => p.itemId ? [p.itemId] : [])]);
    const withoutUser = <T extends { userId: string }>(row: T) => { const { userId: _owner, ...rest } = row; void _owner; return rest; };
    const photos = new Set(photoRows(scoped).map(p => p.entryId));
    const wishes = exchangeWishes(scoped);
    return parseExport({ format: 'packbinder-export', version: 1, exportId: ulid(), createdAt: new Date().toISOString(), instance: { packageVersions: packageVersions(scoped) },
      account: raw.account, items: [...ids].map(id => itemDescriptor(scoped, id)),
      folders: raw.folders.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
      // Der Besitzbeginn gehört nicht in die Datei: Wiederherstellen setzt ihn neu (Spec Preise §2).
      entries: raw.entries.map(({ ownedSince: _since, ...e }) => { void _since; return { ...withoutUser(e), viaOwnProductId: e.viaOwnProductId && ownIds.has(e.viaOwnProductId) ? e.viaOwnProductId : null, ...(photos.has(e.id) ? { photo: true } : {}) }; }),
      // Die Ablehnung durch den Admin gilt nur in dieser Instanz und reist nicht mit (Plan M5 C2).
      // Die Zurückhaltung importierter Produkte reist mit (Spec Umzug §2.2), als Kennzeichen ohne Zeitpunkt.
      ownProducts: raw.ownProducts.map(({ rejectedAt: _rejected, reviewHeldAt, ...p }) => { void _rejected; return { ...withoutUser(p), set: setDescriptor(scoped, p.setId) ?? p.restoredItem?.set ?? null, ...(reviewHeldAt ? { reviewHeld: true } : {}) }; }),
      snapshots: raw.snapshots.map(withoutUser), addons: raw.addons, themes: exportThemes(scoped), ideas: exportIdeas(scoped), pending: raw.pending.map(withoutUser),
      orderImportKeys: raw.orderKeys, valueRules: exportValueRules(scoped), priceAlerts: exportPriceAlerts(scoped), monthlyReport: exportMonthlyReport(scoped),
      wishlist: { items: [...new Set(wishes.map(w => w.itemId))].map(id => itemDescriptor(scoped, id)), rows: wishes } });
  });
}
