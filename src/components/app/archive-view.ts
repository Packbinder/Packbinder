// Ansicht der Bestandslisten in der Adresse (Spec Öffnen §5, Spec Verkaufen §2): `archiv=1` alle Archivierten, `geoeffnet` bzw. `verkauft`
// nur diese, `bestellt` die bestellten Posten (Spec Bestellt §2; die gehören nicht zu „alle Archivierten“). Eigene Datei, damit Server-Seite und Filter (Client) denselben Wert lesen.
export const ARCHIVE_PARAM = { archive: '1', opened: 'geoeffnet', sold: 'verkauft', ordered: 'bestellt' } as const;
export type ListView = keyof typeof ARCHIVE_PARAM | 'active';
/** Ansicht aus dem Parameter `archiv`; Unbekanntes ist die aktive Liste. */
export const listView = (param: string): ListView => (Object.keys(ARCHIVE_PARAM) as (keyof typeof ARCHIVE_PARAM)[]).find(key => ARCHIVE_PARAM[key] === param) ?? 'active';
/** Archiv der Liste dieser Art (Karten oder Produkte), im Spiel oder über alle (Codeprüfung 02.11.2026: Karten führten ins Produktarchiv). */
export function archiveHref(kind: 'card' | 'sealed', game?: string) {
  const query = { archiv: ARCHIVE_PARAM.archive };
  if (game) return { pathname: kind === 'card' ? '/collection/[game]/cards' as const : '/collection/[game]/sealed' as const, params: { game }, query };
  return { pathname: kind === 'card' ? '/collection/cards' as const : '/collection/sealed' as const, query };
}
