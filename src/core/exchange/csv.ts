import type { UserContext } from '../auth/types';
import { protectCell } from './csv-parse';
import { exportCollection } from './export';
export async function exportCsv(ctx: UserContext): Promise<string> {
  const doc = await exportCollection(ctx); const items = new Map(doc.items.map(i => [i.id, i]));
  const products = new Map(doc.ownProducts.map(p => [p.id, p])); const folders = new Map(doc.folders.map(f => [f.id, f.name]));
  // CSV-Injection (OWASP): `protectCell` setzt ein ' vor Formelzeichen an jedem möglichen Feldanfang, auch nach Komma, Tab oder Zeilenumbruch; der
  // eigene Import nimmt es wieder heraus. Zahlen bleiben; Zellen mit ;, ", Komma oder Umbruch in Anführungszeichen.
  const escape = (value: unknown) => {
    const raw = value == null ? '' : String(value); const s = typeof value === 'string' ? protectCell(raw) : raw;
    return /[;,"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  // Kaufpreis als Minor je Stück mit eigener Währungsspalte, nie fest EUR (Plan Preise T4.7a). Status und Datum (Spec Öffnen §1), dann der
  // Verkauf (Spec Verkaufen §1): Stückpreis in Minor, Währung, Gebühren für den Posten in Minor, Plattform; leer heißt unbekannt.
  const rows: unknown[][] = [['Spiel', 'Art', 'Set', 'Nummer', 'Name', 'Variante', 'Sprache', 'Zustand', 'Menge', 'Kaufpreis (Minor je Stück)', 'Währung', 'Kaufdatum', 'Ordner', 'Notiz', 'Status', 'Statusdatum',
    'Verkaufspreis (Minor je Stück)', 'Verkaufswährung', 'Gebühren (Minor)', 'Plattform', 'Grading', 'Note', 'Zertifikat']];
  for (const entry of doc.entries) {
    const item = entry.itemId ? items.get(entry.itemId) : null; const own = entry.ownProductId ? products.get(entry.ownProductId) : null;
    rows.push([item?.gameId ?? own?.gameId, item?.kind ?? own?.kind, item?.set?.code ?? own?.set?.code ?? own?.restoredItem?.set?.code,
      item?.number ?? own?.number, item?.nameDe ?? item?.nameEn ?? own?.name, entry.variant, entry.language, entry.condition,
      entry.quantity, entry.purchaseMinor, entry.purchaseCurrency, entry.purchaseDate, entry.folderId ? folders.get(entry.folderId) : '', entry.note,
      entry.status ?? 'active', entry.statusAt, entry.saleMinor, entry.saleCurrency, entry.saleFeesMinor, entry.salePlatform, entry.gradeCompany, entry.gradeLabel, entry.gradeCert]);
  }
  return '\uFEFF' + rows.map(row => row.map(escape).join(';')).join('\r\n') + '\r\n';
}
