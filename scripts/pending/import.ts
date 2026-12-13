// Einstieg für `pnpm import:pending` und das gebündelte `dist/import/pending.mjs` im Image (Spec Bestellungen, Plan P1).
import { runPendingImportCli } from '../../src/core/exchange/pending-import-cli';
void runPendingImportCli(process.argv.slice(2), process.env).then(result => {
  console.log(JSON.stringify(result.output, null, 2)); process.exitCode = result.code;
}, (error: unknown) => { console.error(JSON.stringify({ status: 'error', error: error instanceof Error ? error.name : 'ERROR' })); process.exitCode = 1; });
