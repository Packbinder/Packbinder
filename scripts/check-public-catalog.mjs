import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Same pointer format as package-download.ts; authenticity is checked by the app before import.
export async function checkPublicCatalog() {
  const url = 'https://data.packbinder.com/catalog/v1/latest.json';
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > 4096) throw new Error('Wegweiser zu groß');
    const pointer = JSON.parse(text);
    if (pointer?.format !== 1 || typeof pointer.version !== 'string' || !/^\d{8}\.[1-9]\d*$/.test(pointer.version)) throw new Error('Kein gültiges Paket genannt');
    return pointer.version;
  } catch (error) {
    throw new Error(`Öffentliches Image wird nicht veröffentlicht: ${url} muss erreichbar sein und ein Paket nennen (${error.message}).`);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(`Katalogquelle erreichbar: ${await checkPublicCatalog()}`);
}
