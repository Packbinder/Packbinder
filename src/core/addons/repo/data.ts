import { ulid } from 'ulidx';
import type { UserContext } from '../../auth/types';
import { getRuntime } from '../../runtime';
import { fail } from '../../collection/rules';
import { userTables } from '../../userdata/registry';
import { registeredAddons } from '../registry';
import { valueEntries } from '../../pricing/repo/values';
import { itemPriceHistory } from '../../pricing/visibility';
import { sourceCurrency } from '../../pricing/store/read';
import type { AddonRow } from '../types';

export function addonRows(ctx: UserContext, addonId: string, name: string, action: 'list' | 'insert' | 'update' | 'delete', id?: string, input: AddonRow = {}): AddonRow[] {
  const table = registeredAddons().find(a => a.addon.manifest.id === addonId)?.addon.manifest.tables.find(t => t.name === name);
  if (!table) fail('NOT_FOUND');
  const db = ctx.db ?? getRuntime().db; const c = db.$client;
  const quote = (v: string) => `"${v.replaceAll('"', '""')}"`;
  const q = quote(table.name); const owner = quote(table.userColumn);
  if (action === 'list') return c.prepare(`SELECT * FROM ${q} WHERE ${owner} = ? ORDER BY id`).all(ctx.userId) as AddonRow[];
  if (action === 'delete') { c.prepare(`DELETE FROM ${q} WHERE id = ? AND ${owner} = ?`).run(id!, ctx.userId); return []; }
  const columns = new Set((c.pragma(`table_info(${q})`) as { name: string }[]).map(c => c.name));
  const data = Object.entries(input).filter(([key]) => key !== 'id' && key !== table.userColumn);
  if (data.some(([key, value]) => !columns.has(key) || !(value === null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)))) fail('NOT_ELIGIBLE');
  const provided = Object.fromEntries([...data, [table.userColumn, ctx.userId]]);
  const references = c.pragma(`foreign_key_list(${q})`) as { table: string; from: string; to: string }[];
  for (const fk of references) {
    const value = provided[fk.from]; if (value == null) continue;
    const target = userTables().find(t => t.table === fk.table); if (!target) continue;
    const ownerColumn = 'column' in target.match ? target.match.column : 'value';
    const targetColumn = fk.to || (c.pragma(`table_info(${quote(fk.table)})`) as { name: string; pk: number }[]).find(col => col.pk === 1)?.name;
    if (!targetColumn || !c.prepare(`SELECT 1 FROM ${quote(fk.table)} WHERE ${quote(targetColumn)} = ? AND ${quote(ownerColumn)} = ?`).get(value, ctx.userId)) fail('NOT_FOUND');
  }
  if (action === 'insert') {
    const entries = [...data, ['id', ulid()], [table.userColumn, ctx.userId]];
    return c.prepare(`INSERT INTO ${q} (${entries.map(([key]) => quote(String(key))).join(',')}) VALUES (${entries.map(() => '?').join(',')}) RETURNING *`).all(...entries.map(([, v]) => v)) as AddonRow[];
  }
  if (!data.length) return [];
  return c.prepare(`UPDATE ${q} SET ${data.map(([key]) => `${quote(key)} = ?`).join(',')} WHERE id = ? AND ${owner} = ? RETURNING *`).all(...data.map(([, v]) => v), id!, ctx.userId) as AddonRow[];
}
/**
 * Preispunkte der eigenen (Objekt, Variante) über dieselbe Sichtbarkeitsprüfung wie der Verlauf (`itemPriceHistory`: Profil,
 * eigene Kombination, ab dem Besitzbeginn). Es sind Änderungspunkte: ein Wert gilt bis zum nächsten Punkt, `valueMinor: null`
 * heißt ab hier kein Marktpreis.
 */
export function addonPricePoints(ctx: UserContext) {
  const combos = new Map<string, { itemId: string; variant: string | null }>();
  for (const { entry, kind } of valueEntries(ctx)) {
    if (!entry.itemId) continue;
    const variant = kind === 'card' ? entry.variant : null;
    combos.set(JSON.stringify([entry.itemId, variant]), { itemId: entry.itemId, variant });
  }
  const points = new Map<string, { source: string; externalId: string; field: string; currency: string; day: string; valueMinor: number | null }>();
  for (const { itemId, variant } of combos.values()) for (const series of itemPriceHistory(ctx, itemId, variant)?.series ?? [])
    for (const p of series.points) points.set(JSON.stringify([series.source, series.externalId, series.field, p.day]),
      { source: series.source, externalId: series.externalId, field: series.field, currency: sourceCurrency(series.source), day: p.day, valueMinor: p.minor });
  return [...points.values()];
}
