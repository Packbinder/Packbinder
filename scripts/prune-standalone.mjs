// Security-Check Durchgang 3: Der Standalone-Baum ist das Image. Das Tracing von Next.js nimmt über die Standardpfade in `src/core/config.ts`
// (`resolve('catalog/package')` usw.) das ganze Projekt mit, auch Doku mit Betriebsinterna, Tests, Skripte und die Spiegel-Listen, die der
// öffentliche Spiegel weglässt. Nach `next build` bleibt deshalb nur diese Erlaubt-Liste; was neu hinzukommt, bleibt draußen.
// `check-standalone.mjs` prüft den Baum noch einmal.
import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STANDALONE_TOP = new Set(['.next', 'node_modules', 'package.json', 'server.js', 'dist', 'catalog', 'modules', 'drizzle', 'docker', 'messages', 'src', 'LICENSE']);

export async function strayEntries(dir) {
  return (await readdir(dir)).filter(name => !STANDALONE_TOP.has(name)).sort();
}

/**
 * Wie der Image-Baum gegen die Spiegel-Listen geprüft wird (`check-standalone.mjs`, Rauchtest (a2)): `lists` mit `mirror/exclude.txt` im Checkout;
 * `mirror` nur im öffentlichen Spiegel, erkennbar an `MIRROR_SOURCE` (dort fehlen Listen und Prüfer, der Baum ist schon gefiltert). Sonst ein Fehler:
 * Ein privater Checkout ohne Listen besteht nicht still.
 */
export function imageListCheck(root) {
  if (existsSync(join(root, 'mirror/exclude.txt'))) return 'lists';
  if (existsSync(join(root, 'MIRROR_SOURCE'))) return 'mirror';
  throw new Error('Weder mirror/exclude.txt noch MIRROR_SOURCE: Image-Prüfung mit den Spiegel-Listen nicht möglich');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = resolve('.next/standalone');
  const stray = await strayEntries(dir);
  for (const name of stray) await rm(join(dir, name), { recursive: true, force: true });
  console.log(`Standalone: ${stray.length} Einträge außerhalb der Erlaubt-Liste entfernt`);
}
