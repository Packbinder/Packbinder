import { z } from 'zod';
import { packageIdSchema } from './package-format';
export const packageAliasSchema = z.strictObject({ oldId: packageIdSchema, newId: packageIdSchema, reason: z.string().min(1), createdAt: z.iso.datetime() });
export type PackageAlias = z.infer<typeof packageAliasSchema>;
// Both register and package use the same graph rules. Key revocations do not revoke IDs.
export function validateAliases(aliases: readonly (PackageAlias & { game?: string })[], ids: ReadonlyMap<string, { game: string; kind: string }>): void {
  const graph = new Map<string, string>();
  for (const a of aliases) {
    const old = ids.get(a.oldId); const next = ids.get(a.newId);
    if (!old || !next || old.kind === 'set' || old.kind !== next.kind || old.game !== next.game || a.game !== undefined && a.game !== old.game) throw new Error('Ungültige Alias-ID, Spiel, Art');
    if (graph.has(a.oldId)) throw new Error('Doppelter Alias'); graph.set(a.oldId, a.newId);
  }
  for (const start of graph.keys()) {
    let id = start; const seen = new Set<string>();
    for (let hops = 0; graph.has(id); hops++) {
      if (seen.has(id) || hops >= 5) throw new Error('Alias-Zyklus oder mehr als fünf Schritte');
      seen.add(id); id = graph.get(id)!;
    }
  }
  for (const target of graph.values()) if (graph.has(target)) throw new Error('Alias-oldId ist selbst Ziel');
}
