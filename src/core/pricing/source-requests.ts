import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { instanceMeta } from '../db/schema/meta';
import { runInTransaction } from '../db/tx';
import type { SourceModule } from '../modules/source-module';

export class SourceBudgetError extends Error {
  readonly code = 'SOURCE_BUDGET_EXHAUSTED';
  constructor(sourceId: string) { super(`${sourceId}: Budget der letzten 24 Stunden erschöpft`); }
}
export type RequestBudget = { take(): void };
const HOUR = 3_600_000;
/**
 * Gleitendes 24-Stunden-Budget einer Quelle mit `requestBudget` (Spec Preise §7.2), in der Hauptdatei (`instance_meta`,
 * Schlüssel `source:<id>:requests`, Anfragen je Stunde). Zählt jede Stunde, die das Fenster berührt, also eher zu viel als zu
 * wenig. `take` vor jeder Anfrage, in einer eigenen kleinen Transaktion; übersteht so Neustarts und gilt über alle Spiele.
 */
export function requestBudget(db: Db, source: SourceModule, now: () => Date = () => new Date()): RequestBudget {
  const limit = source.requestBudget?.perDay; const key = `source:${source.id}:requests`;
  return { take() {
    if (!limit) return;
    runInTransaction(db, tx => {
      const at = now().getTime(); let buckets: Record<string, number> = {};
      // Nur dieser Code schreibt den Wert; ein unlesbarer Wert zählt wie ein leeres Fenster.
      try { const parsed: unknown = JSON.parse(tx.select().from(instanceMeta).where(eq(instanceMeta.key, key)).get()?.value ?? '{}'); if (parsed && typeof parsed === 'object') buckets = parsed as Record<string, number>; } catch { buckets = {}; }
      const kept = Object.fromEntries(Object.entries(buckets).filter(([hour, n]) => Number.isSafeInteger(n) && Date.parse(`${hour}:00:00Z`) + HOUR > at - 24 * HOUR));
      if (Object.values(kept).reduce((sum, n) => sum + n, 0) >= limit) throw new SourceBudgetError(source.id);
      const hour = new Date(at).toISOString().slice(0, 13); kept[hour] = (kept[hour] ?? 0) + 1;
      const value = JSON.stringify(kept);
      tx.insert(instanceMeta).values({ key, value }).onConflictDoUpdate({ target: instanceMeta.key, set: { value } }).run();
    });
  } };
}
