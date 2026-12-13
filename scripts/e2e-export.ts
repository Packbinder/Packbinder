// Schreibt den E2E-Export (A4) über die Objekte eines Pakets: tsx scripts/e2e-export.ts <paket> <spiel> <datei>
import { writeFileSync } from 'node:fs';
import { e2eExport, packageItems } from '../tests/helpers/e2e-data';

const [dir, game, file] = process.argv.slice(2);
if (!dir || !game || !file) throw new Error('Aufruf: tsx scripts/e2e-export.ts <paket> <spiel> <datei>');
// „Heute“ in der Zeitzone der Instanz (wie die Tagesstände), nicht in UTC: sonst fehlt zwischen Mitternacht und 2 Uhr
// (Europe/Berlin) der jüngste Tagesstand, und der Graph zeigt eine Lücke zu viel.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TZ || 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
writeFileSync(file, JSON.stringify(e2eExport(packageItems(dir, game), today), null, 2));
