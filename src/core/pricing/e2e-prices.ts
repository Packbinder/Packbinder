import type { Db } from '../db/client';
import { openPriceFileWrite, pricesDirFor } from '../db/prices/file';
import { runInTransaction } from '../db/tx';
import { e2ePriceKeys, recordE2EFetch } from '../userdata/instance/e2e-seed';
import { beginImport, recordImportFailure } from './store/import';
import { markGameMigrated } from './store/markers';
import { sourceCurrency, withPriceRead } from './store/read';

// E2E-Preise (Plan M5, A4; Plan Preise T1.4): nur mit E2E_SEED=1, im Worker (Aufgabe `e2e-prices`). Synthetische Zahlen.
export const E2E_PRICE_DAYS = 30;
// Tage ohne jeden Abruf (Lücke) und Tage mit ausgeschalteter Quelle, gezählt ab dem ältesten Tag.
const GAPS = new Set([10, 11]);
const OFF = new Set([20, 21]);

function dayBefore(today: string, n: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/**
 * Preise für jeden Preis-Schlüssel der Spiele (EUR und USD) über E2E_PRICE_DAYS Tage, mit zwei Lücken und zwei Tagen „Quelle aus“, über
 * den Import-Weg der Preisdatei (Spec Preise §4.2); das Spiel liest danach über seine Preisdatei. Ein zweiter Start ändert nichts.
 */
export function seedE2EPrices(main: Db, opts: { games: string[]; today: string }): { pricePoints: number; gapDays: number; offDays: number } {
  const keys = runInTransaction(main, tx => e2ePriceKeys(tx, opts.games));
  if (!keys.length) return { pricePoints: 0, gapDays: 0, offDays: 0 };
  let pricePoints = 0;
  for (const gameId of new Set(keys.map(k => k.gameId))) {
    markGameMigrated(main, gameId, new Date());
    const file = openPriceFileWrite(pricesDirFor(main), gameId);
    try {
      for (const source of new Set(keys.filter(k => k.gameId === gameId).map(k => k.source))) {
        const own = keys.filter(k => k.gameId === gameId && k.source === source); const offset = keys.indexOf(own[0]);
        // Geschrieben werden nur Tage nach dem letzten ok-Abruf: ein zweiter Start ändert nichts; hat der Preisabruf der Ersteinrichtung
        // heute „aus“ vermerkt (TCGCSV), setzt ein neuer Seed nur den heutigen Tag wieder als ok (ältere Tage nimmt der Import nicht mehr an).
        const last = withPriceRead(main, { day: opts.today, maxAgeDays: 0 }, read => read.okRuns(own[0]).map(run => run.day).sort().at(-1));
        for (let i = 0; i < E2E_PRICE_DAYS; i++) {
          if (GAPS.has(i)) continue;
          const day = dayBefore(opts.today, E2E_PRICE_DAYS - 1 - i);
          const attemptedAt = `${day}T05:17:00.000Z`;
          // Ein Marktwert gilt für ein Konto erst ab dem ersten ok-Abruf nach dem Besitzbeginn (Spec Preise §2). E2E-Tests legen
          // Posten erst nach dem Seed an; der heutige Abruf gilt in der Preisdatei daher als am Ende des Folgetags veröffentlicht,
          // nach jedem Posten des Laufs, gleich wann am Tag er startet. Mit 05:17Z blieb die Preiszelle ab 05:17Z leer.
          const publishedAt = new Date(day === opts.today ? `${dayBefore(opts.today, -1)}T23:59:59.999Z` : attemptedAt);
          const status = OFF.has(i) ? 'off' as const : 'ok' as const;
          if (status === 'ok') pricePoints += own.length;
          if (last && day <= last) continue;
          if (status === 'off') recordImportFailure(file, { source, day, now: publishedAt, status, error: null });
          else {
            // Die Währung der Reihe ist die der Quelle (USD für TCGCSV), sonst landete USD als EUR-Reihe.
            const job = beginImport(file, { source, currency: sourceCurrency(source), scope: own });
            for (const [n, key] of own.entries()) job.add(key.externalId, { [key.field]: (1500 + (i * 37 + (offset + n) * 211) % 400) / 100 });
            job.commit({ day, now: publishedAt, dataCreatedAt: null });
          }
          runInTransaction(main, tx => recordE2EFetch(tx, { source, gameId, day, attemptedAt, status }));
        }
      }
    } finally { file.close(); }
  }
  return { pricePoints, gapDays: GAPS.size, offDays: OFF.size };
}
