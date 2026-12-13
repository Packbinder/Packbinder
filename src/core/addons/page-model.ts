import { z } from 'zod';

// Ansichtsmodell einer Addon-Seite (Plan M5 C3): serialisierbar, kein React und kein HTML. Der Kern prüft es mit diesem
// Schema und rendert es mit eigenen Bausteinen; jeder Text erscheint als Text.
const text = (max: number) => z.string().max(max);
const cell = z.union([text(500), z.number().finite(), z.null()]);
const block = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: text(5000) }),
  z.strictObject({ type: z.literal('table'), columns: z.array(text(100)).min(1).max(20), rows: z.array(z.array(cell).max(20)).max(500) })
    .refine(table => table.rows.every(row => row.length === table.columns.length), { message: 'Zeilenlänge passt nicht zu den Spalten' }),
  z.strictObject({ type: z.literal('stats'), items: z.array(z.strictObject({ label: text(100), value: z.union([text(100), z.number().finite()]) })).min(1).max(20) }),
]);
export const addonPageSchema = z.strictObject({ title: z.string().min(1).max(120), blocks: z.array(block).max(50) });
export type AddonPage = z.infer<typeof addonPageSchema>;
export type AddonPageBlock = AddonPage['blocks'][number];
