// Lokaler Bild-Server auf Loopback (Spec Bilder, Abnahme): Tests rufen nie TCGdex, Scryfall, LorcanaJSON, TCGCSV oder einen
// Spiegel echt ab. `/<ref>/<größe>` liefert ein kleines synthetisches Bild; `routes` ersetzt einzelne Pfade.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

/** Kleinstes gültiges WebP (1×1, verlustfrei); Browser dekodieren es, die Typprüfung erkennt es an den ersten Bytes. */
export const TINY_WEBP = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
export type ImageServer = Awaited<ReturnType<typeof imageServer>>;
export async function imageServer(cleanup: (fn: () => unknown) => void, opts: { delayMs?: number; port?: number } = {}) {
  const requests: { path: string; authorization?: string; at: number }[] = [];
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>();
  let active = 0; let maxActive = 0;
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://loopback').pathname;
    requests.push({ path, authorization: req.headers.authorization, at: Date.now() });
    active++; maxActive = Math.max(maxActive, active); res.on('close', () => { active--; });
    const reply = () => {
      const route = routes.get(path); if (route) { route(req, res); return; }
      res.writeHead(200, { 'content-type': 'image/webp', 'content-length': TINY_WEBP.length }).end(TINY_WEBP);
    };
    if (opts.delayMs) setTimeout(reply, opts.delayMs); else reply();
  });
  server.listen(opts.port ?? 0, '127.0.0.1'); await once(server, 'listening');
  cleanup(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const { port } = server.address() as AddressInfo;
  return { port, url: `http://127.0.0.1:${port}/`, requests, routes, server, maxActive: () => maxActive };
}
