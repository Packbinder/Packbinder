// Einstieg für `pnpm import:pkmn-studio` und das gebündelte `dist/import/pkmn-studio.mjs` im Image (Plan U3).
import { runImportCli } from '../../modules/importers/pkmn-studio/cli';
void runImportCli(process.argv.slice(2), process.env).then(result => {
  console.log(JSON.stringify(result.output, null, 2)); process.exitCode = result.code;
}, (error: unknown) => { console.error(JSON.stringify({ status: 'error', error: error instanceof Error ? error.name : 'ERROR' })); process.exitCode = 1; });
