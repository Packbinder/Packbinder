import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { instanceMeta } from '../db/schema/meta';
import { runInTransaction } from '../db/tx';
import { insertIdea, updateIdea, visibleIdeas } from '../userdata/instance/ideas';
import { SEED_IDEAS, type SeedIdea } from './seed';
import type { IdeaTopic } from './topics';

type Addition = SeedIdea & { topics: IdeaTopic[]; status?: 'planned' };
export const EXTRA_IDEAS: Addition[] = [
  {"titleDe": "Produkte per Freitext erfassen", "bodyDe": "Set, Produkttyp und Sprache aus einer Beschreibung erkennen lassen und vor dem Eintragen prüfen.", "titleEn": "Add products from free text", "bodyEn": "Recognise set, product type and language from a description, then review before adding.", "topics": ["ki", "erfassen"]},
  {"titleDe": "Grading: Preise, Population und Einsenden", "bodyDe": "Marktpreise je Note und PSA-/CGC-Population zeigen. Kosten und möglichen Mehrwert einer Einsendung gegenüberstellen.", "titleEn": "Grading: prices, population and submission", "bodyEn": "Show market prices by grade and PSA/CGC population. Compare submission costs with possible added value.", "topics": ["preise", "sammlung"]},
  {"titleDe": "Portfolio: Wert und investiertes Kapital", "bodyDe": "Wertentwicklung und investiertes Kapital in einem gemeinsamen Verlauf vergleichen.", "titleEn": "Portfolio: value and invested capital", "bodyEn": "Compare collection value and invested capital over time in one chart.", "topics": ["preise", "sammlung"]},
  {"titleDe": "Sets und Produkte vergleichen", "bodyDe": "Bewertungen mit Begründung, Top-Picks und Vergleiche zwischen Sets zeigen.", "titleEn": "Compare sets and products", "bodyEn": "Show scores with explanations, top picks and comparisons between sets.", "topics": ["markt", "ki"]},
  {"titleDe": "KI-Einschätzung zu Markt und Trend", "bodyDe": "Marktlage und Trends beschreiben, mit Unsicherheiten und Quellen; keine Kauf- oder Verkaufsanweisung.", "titleEn": "AI assessment of markets and trends", "bodyEn": "Describe market conditions and trends with uncertainty and sources, without instructions to buy or sell.", "topics": ["ki", "markt"]},
  {"titleDe": "Marktlage, Markt-Index und Nachrichten", "bodyDe": "Marktbewegungen, einen zusammengefassten Index und relevante Nachrichten je Spiel zeigen.", "titleEn": "Market conditions, index and news", "bodyEn": "Show market movements, an aggregate index and relevant news for each game.", "topics": ["markt"]},
  {"titleDe": "Reprint-Lage je Set", "bodyDe": "Bekannte Neuauflagen und ihre Quellen je Set zusammenstellen.", "titleEn": "Reprint outlook by set", "bodyEn": "Collect known reprints and their sources for each set.", "topics": ["markt"]},
  {"titleDe": "Benachrichtigungen bei Ereignissen", "bodyDe": "Über gewählte Ereignisse informieren, etwa Preisbewegungen im Bestand oder einen erreichten Zielpreis.", "titleEn": "Event notifications", "bodyEn": "Notify about selected events, such as collection price movements or a reached target price.", "topics": ["hinweise", "preise"]},
  {"titleDe": "Verkaufskandidaten mit Zielpreis", "bodyDe": "Posten für einen möglichen Verkauf vormerken und einen Zielpreis festhalten.", "titleEn": "Sale candidates with target prices", "bodyEn": "Mark collection entries for a possible sale and record a target price.", "topics": ["sammlung"]},
  {"titleDe": "Punkte und Abzeichen für Beiträge", "bodyDe": "Geprüfte Beiträge zur gemeinsamen Datenpflege mit Punkten und Abzeichen würdigen.", "titleEn": "Points and badges for contributions", "bodyEn": "Recognise reviewed contributions to shared data with points and badges.", "topics": ["gemeinschaft"]},
  {"titleDe": "Wissensartikel für alle Spiele", "bodyDe": "Grundlagen zu Grading, Lagerung, Seltenheit und Master-Sets für alle Spiele bereitstellen.", "titleEn": "Knowledge articles for all games", "bodyEn": "Provide guidance on grading, storage, rarity and master sets for all games.", "topics": ["oeffentlich"]},
  {"titleDe": "Öffentliche Set-Seiten", "bodyDe": "Set-Informationen ohne Anmeldung zugänglich machen, ohne private Sammlungsdaten.", "titleEn": "Public set pages", "bodyEn": "Make set information available without signing in, without private collection data.", "topics": ["oeffentlich"]},
  {"titleDe": "Landingpage", "bodyDe": "Eine öffentliche Einstiegsseite zu Packbinder und seinen Funktionen anbieten.", "titleEn": "Landing page", "bodyEn": "Provide a public introduction to Packbinder and its features.", "topics": ["oeffentlich"], "status": "planned"},
];
const INITIAL_TOPICS: IdeaTopic[][] = [
  ['ki', 'erfassen'], ['erfassen'], ['sammlung'], ['sammlung'], ['preise', 'sammlung'], ['sammlung'],
  ['sammlung'], ['markt'], ['preise'], ['sammlung'], ['ki', 'sammlung'], ['sammlung'],
];
const DONE = new Set([2, 3, 5, 6, 9]);
/** Only a seeded instance is upgraded. Keep original IDs, votes and admin edits. Marker and data commit together. */
export function upgradeIdeaSeed(db: Db): void {
  runInTransaction(db, tx => {
    if (tx.select().from(instanceMeta).where(eq(instanceMeta.key, 'ideas:seeded')).get()?.value !== '1') return;
    for (const row of visibleIdeas(tx)) {
      const index = SEED_IDEAS.findIndex(s => s.titleDe === row.titleDe && s.titleEn === row.titleEn && s.bodyDe === row.bodyDe && s.bodyEn === row.bodyEn);
      if (index < 0 || row.status !== 'open' || row.topics.length) continue;
      updateIdea(tx, row.id, { topics: INITIAL_TOPICS[index], status: DONE.has(index) ? 'done' : 'open',
        ...(index === 7 ? { bodyDe: 'Preise und Verfügbarkeit einordnen und mögliche Kaufchancen mit Begründung zeigen.', bodyEn: 'Explain prices and availability and show possible buying opportunities with reasons.' } : {}) });
    }
    for (const input of EXTRA_IDEAS) insertIdea(tx, input);
    tx.update(instanceMeta).set({ value: '2' }).where(eq(instanceMeta.key, 'ideas:seeded')).run();
  });
}
