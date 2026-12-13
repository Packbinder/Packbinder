// Einstieg für `pnpm import:price-archive` und das gebündelte `dist/import/price-archive.mjs` im Image (Plan Umzug A1).
import { runPriceArchiveCli } from '../../src/core/pricing/archive-cli';
void runPriceArchiveCli(process.argv.slice(2), process.env).then(result => {
  console.log(JSON.stringify(result.output, null, 2)); process.exitCode = result.code;
}, (error: unknown) => { console.error(JSON.stringify({ status: 'error', error: error instanceof Error ? error.name : 'ERROR' })); process.exitCode = 1; });
