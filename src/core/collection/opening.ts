import { sweepPhotos } from './photos';
import type { UserContext } from '../auth/types';
import { mergeWithTwin, objectKind, resolveInput } from './commands';
import { distributeTree, fixedInOpening, redistributeAfterChange, type Distribution } from './distribution';
import { collectionConfig, fail, validDate, validateEntry } from './rules';
import * as store from './repo/store';
import { collectionTransaction } from './transaction';
import type { Entry, EntryInput, EntryWrite } from './types';

// Öffnen mit Einstand (Spec Öffnen §1–§3, Plan O2). Jede Öffnung ist ein eigener Posten mit Status `opened`; sein Inhalt verweist
// über `opened_from_entry_id` auf ihn. Alle Kommandos laufen in einer synchronen `BEGIN IMMEDIATE`-Transaktion.
export type { Distribution } from './distribution';
/** Eine Öffnung mit ihrem Inhalt (jeder Status) für die Oberfläche. */
export type OpeningView = {
  opening: Entry; content: Entry[];
  /** Einstand des Inhalts in der Währung der Öffnung (bekannte Kaufpreise); `null`, wenn kein Inhalts-Stück einen hat. */
  contentCostMinor: number | null;
  /** Von Hand gesetzte Preise liegen über dem Einstand der Öffnung (Hinweis). */
  manualExceeds: boolean;
  /** Noch nicht verteilter Einstand (etwa ohne Inhalt, „später weiter erfassen“). */
  unassignedMinor: number;
};
export type OpenOptions = { quantity: number; date: string };
export const OPENING_CONTENT_MAX = 200;

function openSync(scoped: UserContext, entryId: string, opts: OpenOptions): Entry {
  const row = store.entry(scoped, entryId); if (!row) fail('NOT_FOUND');
  if (row.status !== 'active') fail('ENTRY_NOT_ACTIVE');
  if (objectKind(scoped, row) !== 'sealed') fail('OPEN_SEALED_ONLY');
  if (!Number.isInteger(opts.quantity) || opts.quantity < 1 || opts.quantity > row.quantity) fail('INVALID_QUANTITY');
  const patch = { status: 'opened' as const, statusAt: opts.date };
  // Bei Menge > 1 wird geteilt: n Stück geöffnet in einer neuen Zeile, der Rest bleibt aktiv (derselbe Besitz, Spec Öffnen §2).
  return opts.quantity === row.quantity ? store.changeEntry(scoped, entryId, patch)! : store.splitEntry(scoped, entryId, opts.quantity, patch)!;
}
function openingOf(scoped: UserContext, openingId: string): Entry {
  const opening = store.entry(scoped, openingId); if (!opening) fail('NOT_FOUND');
  if (opening.status !== 'opened' || objectKind(scoped, opening) !== 'sealed') fail('NOT_OPENED');
  return opening;
}
function addContentSync(scoped: UserContext, openingId: string, inputs: EntryInput[], extra: Pick<EntryWrite, 'status' | 'statusAt'> = {}): string[] {
  const opening = openingOf(scoped, openingId); const ids: string[] = [];
  for (const input of inputs) {
    const value = resolveInput(scoped, input);
    // Ein mitgegebener Kaufpreis ist von Hand gesetzt; sonst verteilt die Öffnung in ihrer Kaufpreiswährung.
    const purchaseManual = input.purchaseMinor != null;
    // Neue Inhalts-Zeilen zählen wie beim Eintragen gegen die Stundengrenze (Spec Öffnen §2).
    store.takeRate(scoped, 'entry', collectionConfig().entryLimitPerHour);
    ids.push(store.insertEntry(scoped, { ...value, purchaseCurrency: purchaseManual ? value.purchaseCurrency : opening.purchaseCurrency,
      openedFromEntryId: opening.id, purchaseManual, ...extra }).id);
  }
  return ids;
}
/**
 * Inhalt in der Transaktion des Aufrufers anlegen und den Baum neu verteilen (Liste „Zu klären“, Nachtrag Abgleich §2); `extra` behält
 * den Status der Zeile (etwa verkauft). Liefert den Posten, oder `null`, wenn die Verteilung ihn mit einem gleichen zusammenlegte.
 */
export function addOpeningContentSync(scoped: UserContext, openingId: string, input: EntryInput, extra: Pick<EntryWrite, 'status' | 'statusAt'> = {}): Entry | null {
  // Ein verkauft angelegter Posten bekommt hier einmal seinen Anteil, danach bleibt er eingefroren (Gegenlesen PR #77).
  const [id] = addContentSync(scoped, openingId, [input], extra); distributeTree(scoped, openingId, extra.status === 'sold' ? { fresh: id } : {});
  return store.entry(scoped, id) ?? null;
}
function viewSync(scoped: UserContext, openingId: string): OpeningView {
  const opening = store.entry(scoped, openingId); if (!opening) fail('NOT_FOUND');
  if (opening.status !== 'opened') fail('NOT_OPENED');
  const content = store.openingContent(scoped, openingId); const currency = opening.purchaseCurrency;
  // Einstand eines Inhalts-Postens in der Währung der Öffnung; ein geöffneter zählt mit dem aktiven Einstand seines Unterbaums
  // (sein gespeicherter Stückpreis ist bei Menge > 1 abgerundet, Nachbesserung PR #59). `null`: unbekannt.
  const costOf = (row: Entry, depth = 0): number | null => {
    if (row.status !== 'opened' || depth > 32) return row.purchaseCurrency === currency && row.purchaseMinor !== null ? row.purchaseMinor * row.quantity : null;
    const parts = store.openingContent(scoped, row.id).map(child => costOf(child, depth + 1)).filter((v): v is number => v !== null);
    return parts.length ? parts.reduce((sum, v) => sum + v, 0) : null;
  };
  const known = content.map(row => costOf(row)).filter((v): v is number => v !== null);
  const cost = opening.purchaseMinor === null ? null : opening.purchaseMinor * opening.quantity;
  const contentCostMinor = known.length ? known.reduce((sum, v) => sum + v, 0) : null;
  // Aus den festen Preisen wie die Verteilung, auch tiefer im Baum; nie aus dem Einstand der Blätter, der bei einer inneren Öffnung mit
  // mehreren Stück den abgerundeten Stückpreis um Cent übersteigt (Nachprüfung PR #78).
  return { opening, content, contentCostMinor, manualExceeds: cost !== null && fixedInOpening(scoped, openingId, currency) > cost,
    unassignedMinor: cost === null ? 0 : Math.max(0, cost - (contentCostMinor ?? 0)) };
}
function validInputs(inputs: EntryInput[], allowEmpty = false): void {
  if (!Array.isArray(inputs) || (!allowEmpty && !inputs.length)) fail('INVALID_QUANTITY');
  if (inputs.length > OPENING_CONTENT_MAX) fail('TOO_LARGE');
  for (const input of inputs) validateEntry(input);
}
function validOpen(opts: OpenOptions): void {
  if (!opts || typeof opts.date !== 'string') fail('INVALID_DATE');
  validDate(opts.date);
}

/**
 * Öffnet `quantity` Stück eines aktiven Sealed-Postens am Datum `date` (JJJJ-MM-TT, höchstens morgen); liefert den geöffneten Posten.
 * Mit `content` wird der Inhalt in derselben Transaktion angelegt und verteilt (Dialog „Öffnen“); ohne bleibt die Öffnung offen.
 */
export async function openEntry(ctx: UserContext, entryId: string, opts: OpenOptions, content: EntryInput[] = []): Promise<Entry> {
  validOpen(opts); validInputs(content, true);
  return collectionTransaction(ctx, scoped => {
    const opened = openSync(scoped, entryId, opts);
    if (content.length) { addContentSync(scoped, opened.id, content); distributeTree(scoped, opened.id); }
    return store.entry(scoped, opened.id)!;
  });
}
/** Legt Inhalt (Karten und Sealed) einer eigenen Öffnung an und verteilt ihren Einstand neu, rekursiv. Höchstens 200 Zeilen je Aufruf. */
export async function addOpeningContent(ctx: UserContext, openingId: string, inputs: EntryInput[]): Promise<OpeningView> {
  validInputs(inputs);
  return collectionTransaction(ctx, scoped => { addContentSync(scoped, openingId, inputs); distributeTree(scoped, openingId); return viewSync(scoped, openingId); });
}
/** Verteilt den Einstand des Baums einer eigenen Öffnung neu, von der obersten Öffnung an (Spec Öffnen §2); liefert deren Verteilung. */
export async function distribute(ctx: UserContext, openingId: string): Promise<Distribution> {
  return collectionTransaction(ctx, scoped => { openingOf(scoped, openingId); return distributeTree(scoped, openingId)!; });
}
/** Öffnung mit Inhalt, Summe und Hinweisen. */
export async function openingView(ctx: UserContext, openingId: string): Promise<OpeningView> {
  return collectionTransaction(ctx, scoped => viewSync(scoped, openingId));
}
class Preview { constructor(readonly view: OpeningView) {} }
/**
 * Vorschau der Verteilung ohne Änderung: mit `open` wird ein aktiver Posten wie bei `openEntry` geöffnet, sonst muss `entryId` schon
 * geöffnet sein („Inhalt ergänzen“); dann Inhalt wie bei `addOpeningContent`. Alles läuft in einer Transaktion, die zurückgerollt wird.
 */
export async function previewOpening(ctx: UserContext, entryId: string, inputs: EntryInput[], open?: OpenOptions): Promise<OpeningView> {
  validInputs(inputs, true); if (open) validOpen(open);
  try {
    collectionTransaction(ctx, scoped => {
      const openingId = open ? openSync(scoped, entryId, open).id : openingOf(scoped, entryId).id;
      if (inputs.length) addContentSync(scoped, openingId, inputs);
      distributeTree(scoped, openingId);
      throw new Preview(viewSync(scoped, openingId));
    });
  } catch (error) { if (error instanceof Preview) return error.view; throw error; }
  return fail('NOT_FOUND');
}
/**
 * „Doch nicht geöffnet“ (Spec Öffnen §1): `remove` löscht den ganzen Inhalt samt Unterbaum; `detach` löst den direkten Inhalt, nimmt
 * den verteilten Einstand zurück (Kaufpreis leer, außer von Hand) und verteilt geöffneten Inhalt neu. Danach ist der Posten wieder
 * aktiv und wird mit einem gleichen aktiven Posten zusammengeführt (etwa dem Rest beim Teilen). Liefert den aktiven Posten.
 */
export async function resetOpening(ctx: UserContext, openingId: string, mode: 'remove' | 'detach'): Promise<Entry> {
  if (mode !== 'remove' && mode !== 'detach') fail('INVALID_RESET_MODE');
  const entry = collectionTransaction(ctx, scoped => {
    const opening = openingOf(scoped, openingId);
    const tree: Entry[] = []; const queue = [opening.id];
    while (queue.length) for (const child of store.openingContent(scoped, queue.shift()!)) { tree.push(child); queue.push(child.id); }
    // Verkaufte Nachfahren behalten ihren Einstand: erst „Doch nicht verkauft“, dann zurücksetzen (Spec Verkaufen §1).
    if (tree.some(row => row.status === 'sold')) fail('OPENING_HAS_SALES');
    if (mode === 'remove') {
      for (const row of tree.reverse()) store.removeEntry(scoped, row.id);
    } else {
      const content = store.openingContent(scoped, opening.id);
      for (const child of content) store.changeEntry(scoped, child.id, { openedFromEntryId: null, purchaseManual: false, ...(!child.purchaseManual && { purchaseMinor: null }) });
      for (const child of content) if (child.status === 'opened') distributeTree(scoped, child.id);
    }
    const back = mergeWithTwin(scoped, store.changeEntry(scoped, opening.id, { status: 'active', statusAt: null })!);
    // Eine innere Öffnung: der Baum darüber verteilt neu, sonst fehlte ihm der ungerade Cent ihres Anteils (Codeprüfung 02.11.2026).
    if (back.openedFromEntryId) redistributeAfterChange(scoped, back);
    return store.entry(scoped, back.id) ?? back;
  });
  // Gelöschter oder zusammengelegter Inhalt nimmt sein Foto mit (Spec Bilder B4).
  await sweepPhotos(ctx);
  return entry;
}
