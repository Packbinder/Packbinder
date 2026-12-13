import { randomBytes } from 'node:crypto';
import { imageServer } from '../tests/helpers/image-server';

// Passwort nur über TEST_PASSWORD (AGENTS.md); fehlt es, je Lauf neu erzeugt. Die Worker erben die Umgebung.
// Bilder (Spec Bilder): lokaler Bild-Testserver auf 127.0.0.1:3219 für die Testquelle; die App erreicht ihn lokal direkt und in der CI
// über den geteilten Netzwerk-Namensraum des Playwright-Containers (`scripts/e2e-ci.sh`). Kein echter Bildserver.
export default async function globalSetup() {
  process.env.TEST_PASSWORD ||= randomBytes(18).toString('base64url');
  const stops: (() => unknown)[] = [];
  const server = await imageServer(fn => { stops.push(fn); }, { port: 3219 });
  const mails: unknown[] = [];
  server.routes.set('/mail', (req, res) => {
    if (req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(Buffer.from(chunk)));
      req.on('end', () => { mails.push(JSON.parse(Buffer.concat(chunks).toString())); res.writeHead(200).end('{}'); });
    } else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(mails));
  });
  return async () => { for (const stop of stops) await stop(); };
}
