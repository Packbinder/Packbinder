import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';

// Der Healthcheck läuft als eigener Prozess gegen einen lokalen Server; asynchron, damit der Server im Testprozess antworten kann.
let server: Server | undefined;
afterEach(() => new Promise<void>(done => { if (server) server.close(() => done()); else done(); server = undefined; }));
async function serve(status: number, body: string, delayMs = 0): Promise<number> {
  server = createServer((_, res) => { setTimeout(() => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body); }, delayMs); });
  await new Promise<void>(done => server!.listen(0, '127.0.0.1', done));
  return (server.address() as AddressInfo).port;
}
function check(port: number): Promise<{ code: number | string | null | undefined; stderr: string }> {
  return new Promise(done => execFile(process.execPath, ['docker/healthcheck.mjs'], { encoding: 'utf8', env: { ...process.env, PORT: String(port) } },
    (error, _stdout, stderr) => done({ code: error ? error.code : 0, stderr })));
}

test('healthy only with HTTP 200, status ok and db ok', async () => {
  expect(await check(await serve(200, '{"status":"ok","db":"ok"}'))).toEqual({ code: 0, stderr: '' });
});

test('a slow answer is not cut off by the script; Docker --health-timeout decides (TCG-42)', async () => {
  expect(await check(await serve(200, '{"status":"ok","db":"ok"}', 3500))).toEqual({ code: 0, stderr: '' });
}, 20_000);

test('failures exit 1 and name the reason on stderr', async () => {
  const unhealthy = await check(await serve(503, '{"status":"error","db":"error"}'));
  expect(unhealthy.code).toBe(1); expect(unhealthy.stderr).toContain('HTTP 503, status=error, db=error');
  const broken = await check(await serve(200, '<html>'));
  expect(broken.code).toBe(1); expect(broken.stderr).toContain('HTTP 200, status=undefined');
  const port = await serve(200, '{}'); await new Promise<void>(done => server!.close(() => done())); server = undefined;
  const refused = await check(port);
  expect(refused.code).toBe(1); expect(refused.stderr).toMatch(/fetch failed.*ECONNREFUSED/);
}, 20_000);
