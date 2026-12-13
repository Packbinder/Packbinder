import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir } from '../../../tests/helpers/tmp';
import { zip } from '../../../tests/helpers/photos';
import { readZip } from './zip';
const tmp = useTmpDir();

// Nachbesserung #76 (4): Prüfen und Wiederherstellen lesen jeden Eintrag zweimal; die Gesamtgrenze zählt jeden Eintrag nur einmal,
// Größe und CRC werden bei jedem Lesen geprüft.
test('reading an entry again does not count against the total size twice; size and CRC are checked on every read', async () => {
  const path = join(tmp(), 'a.zip'); const a = Buffer.alloc(60, 1); const b = Buffer.alloc(40, 2);
  await writeFile(path, zip([{ name: 'a', data: a, deflate: true }, { name: 'b', data: b }]));
  const archive = await readZip(path, { files: 2, fileBytes: 100, totalBytes: 100, nameBytes: 10 });
  try {
    for (let round = 0; round < 3; round++) { expect(await archive.read('a')).toEqual(a); expect(await archive.read('b')).toEqual(b); }
  } finally { await archive.close(); }
  const bad = join(tmp(), 'b.zip'); const bytes = zip([{ name: 'a', data: a }]); bytes[bytes.indexOf(a) + 5] = 9; await writeFile(bad, bytes);
  const broken = await readZip(bad, { files: 1, fileBytes: 100, totalBytes: 100, nameBytes: 10 });
  try { for (let round = 0; round < 2; round++) await expect(broken.read('a')).rejects.toMatchObject({ code: 'ZIP_INVALID' }); } finally { await broken.close(); }
});
