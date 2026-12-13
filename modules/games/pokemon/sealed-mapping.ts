import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
const id = z.number().int().positive().safe();
const schema = z.object({cm:id,tcgplayer:id,via:z.enum(['ppt','both','tcgcsv']),pptRows:z.array(id)}).strict();
export type SealedMapping = z.infer<typeof schema>;
// Optional private data: resolve at runtime so Next can build without the file in the mirror.
export function readSealedMapping(file: string | URL = join(dirname(fileURLToPath(import.meta.url)), 'mapping/sealed-tcgplayer.jsonl')): SealedMapping[] {
  let content: string;
  try { content = readFileSync(file,'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  const rows = content.split('\n').filter(Boolean).map(line => schema.parse(JSON.parse(line)));
  const cms = new Set<number>(); const tcgs = new Set<number>(); const ppt = new Set<number>();
  for (const row of rows) {
    if (cms.has(row.cm) || tcgs.has(row.tcgplayer) || row.pptRows.some(id => ppt.has(id))) throw new Error('Mehrdeutige Sealed-Zuordnung');
    cms.add(row.cm); tcgs.add(row.tcgplayer); for (const id of row.pptRows) ppt.add(id);
  }
  return rows;
}
