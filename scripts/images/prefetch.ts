// Einstieg für `pnpm images:prefetch` und das gebündelte `dist/images/prefetch.mjs` im Image (Spec Bilder B6).
import { runImagePrefetch } from '../../src/core/images/prefetch';
const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => controller.abort());
void runImagePrefetch(process.argv.slice(2), process.env, { signal: controller.signal }).then(result => {
  console.log(JSON.stringify(result.output, null, 2)); process.exitCode = result.code;
}, (error: unknown) => { console.error(JSON.stringify({ status: 'error', error: error instanceof Error ? error.name : 'ERROR' })); process.exitCode = 1; });
