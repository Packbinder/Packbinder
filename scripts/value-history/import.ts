// Einstieg für `pnpm import:value-history` und das gebündelte `dist/import/value-history.mjs` im Image (Spec Karten §3).
import { runValueHistoryImportCli } from '../../src/core/exchange/value-history-import-cli';
void runValueHistoryImportCli(process.argv.slice(2), process.env).then(result => {
  console.log(JSON.stringify(result.output, null, 2)); process.exitCode = result.code;
}, (error: unknown) => { console.error(JSON.stringify({ status: 'error', error: error instanceof Error ? error.name : 'ERROR' })); process.exitCode = 1; });
