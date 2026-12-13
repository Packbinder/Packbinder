// Lokaler Paket-Server auf Loopback für den Download (Plan M6 R1); Tests rufen nie echte Server ab.
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { testPackage } from './catalog-package';

export type CatalogServer = Awaited<ReturnType<typeof catalogServer>>;
/** Liefert `root/<pfad>` unter `/catalog/v1/<pfad>`; `routes` ersetzt einzelne Pfade, `requests` protokolliert Pfad und Kennung. */
export async function catalogServer(root: string, cleanup: (fn: () => unknown) => void) {
  const requests: { path: string; userAgent?: string; cookie?: string }[] = [];
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>();
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://loopback').pathname; requests.push({ path, userAgent: req.headers['user-agent'], cookie: req.headers.cookie });
    const route = routes.get(path); if (route) { route(req, res); return; }
    const file = join(root, path.slice('/catalog/v1/'.length));
    if (!path.startsWith('/catalog/v1/') || relative(root, file).startsWith('..')) { res.writeHead(404).end(); return; }
    stat(file).then(s => { if (!s.isFile()) throw new Error('kein File'); res.writeHead(200, { 'content-length': s.size }); createReadStream(file).pipe(res); }).catch(() => { res.writeHead(404).end(); });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  cleanup(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const { port } = server.address() as AddressInfo;
  return { port, url: `http://127.0.0.1:${port}/catalog/v1/`, requests, routes, server };
}

/** Legt ein Testpaket als `<root>/<version>/` ab und zeigt `latest.json` darauf. */
export async function publishTestPackage(root: string, options: Parameters<typeof testPackage>[1] & { version: string }) {
  const dir = await testPackage(join(root, options.version), options);
  await writeFile(join(root, 'latest.json'), JSON.stringify({ format: 1, version: options.version }));
  return dir;
}

/** Fingerabdruck aller Dateien eines Ordners, um „unverändert“ zu prüfen. */
export async function dirFingerprint(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out[relative(dir, path)] = createHash('sha256').update(await readFile(path)).digest('hex');
  }
  return out;
}
