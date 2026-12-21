import { checkModule } from '../../scripts/module-check';
// Runs `checkModule` in a fresh process: every case of scripts/module-check.test.ts needs fresh imports of its modules.
checkModule(process.argv[2], process.argv[3]).then(result => console.log(JSON.stringify(result)), error => { console.error(error); process.exitCode = 1; });
