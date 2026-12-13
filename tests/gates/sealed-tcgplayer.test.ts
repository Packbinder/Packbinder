import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
test('private sealed mapping has only sorted, bijective integer IDs', () => {
  const file = 'modules/games/pokemon/mapping/sealed-tcgplayer.jsonl';
  if (!existsSync(file)) return;
  const rows = readFileSync(file,'utf8').trim().split('\n').map(l => JSON.parse(l));
  let previous = 0; const tcg = new Set<number>(); const ppt = new Set<number>();
  for (const row of rows) {
    expect(Object.keys(row).sort()).toEqual(['cm','pptRows','tcgplayer','via']);
    expect(Number.isSafeInteger(row.cm) && row.cm > previous).toBe(true); previous = row.cm;
    expect(Number.isSafeInteger(row.tcgplayer) && row.tcgplayer > 0 && !tcg.has(row.tcgplayer)).toBe(true); tcg.add(row.tcgplayer);
    expect(['ppt','both','tcgcsv']).toContain(row.via);
    for (const id of row.pptRows) { expect(Number.isSafeInteger(id) && id > 0 && !ppt.has(id)).toBe(true); ppt.add(id); }
  }
});
