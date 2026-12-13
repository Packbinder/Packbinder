import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkWriteGuards, EXEMPT_IMPORTS, GUARD_EXEMPT, importsOf, MONTHLY_REPORT_UNSUBSCRIBE } from './write-routes-rules';

test('every writing route handler under src/app/api uses the upload contract', () => {
  const files = globSync('src/app/api/**/route.ts').filter(p => !GUARD_EXEMPT.has(p));
  expect(files).toContain('src/app/api/admin/catalog/sync/route.ts');
  expect(files.flatMap(p => checkWriteGuards(readFileSync(p, 'utf8'), p).map(e => `${p}: ${e}`))).toEqual([]);
});

test.each([
  ['function without guard', 'export async function POST(req: Request) { return Response.json(await req.json()); }', ['POST ohne readUpload/readUploadToFile']],
  ['arrow without guard', 'export const DELETE = async (req: Request) => new Response(null);', ['DELETE ohne readUpload/readUploadToFile']],
  ['guard only in another handler', 'export async function PUT() { return new Response(); }\nexport async function PATCH(req: Request) { await readUpload(req, rule); }', ['PUT ohne readUpload/readUploadToFile']],
  ['destructured handlers', 'export const { POST, GET } = handlers;', ['POST nicht prüfbar (Destrukturierung)']],
  ['re-export', "export { handler as POST } from './other';", ['POST nicht prüfbar (Re-Export)']],
  ['star export', "export * from './other';", ['export * nicht prüfbar']],
  // Codeprüfung 02.11.2026 (medium): der Schutz zählt nur awaitet und vor jeder Verarbeitung.
  ['guard without await', 'export async function POST(req: Request) { readUpload(req, rule); return Response.json(await req.json()); }', ['POST ohne readUpload/readUploadToFile']],
  ['unreachable guard after return', 'export async function POST(req: Request) { return new Response(); await readUpload(req, rule); }', ['POST ohne readUpload/readUploadToFile']],
  ['body read before the guard', 'export async function POST(req: Request) { const data = await req.json(); await readUpload(req, rule); return Response.json(data); }', ['POST ohne readUpload/readUploadToFile']],
  ['body read before the wrapper', 'export async function POST(req: Request) { const data = await req.formData(); return jsonResult(async () => { await readUpload(req, rule); return data; }); }', ['POST ohne readUpload/readUploadToFile']],
  ['guard after an early return', 'export async function POST(req: Request) { if (x) return new Response(); await readUpload(req, rule); return new Response(); }', ['POST ohne readUpload/readUploadToFile']],
])('gate rejects %s', (_, code, errors) => {
  expect(checkWriteGuards(code)).toEqual(errors);
});

test.each([
  ['guard inside a wrapper callback', 'export async function POST(req: Request) { return jsonResult(async () => { const { body } = await readUpload(req, rule); return body; }); }'],
  ['arrow with guard', 'export const PATCH = async (req: Request) => { await readUpload(req, rule); return new Response(); };'],
  ['reading routes only', 'export async function GET() { return new Response(); }\nexport { GET as HEAD };'],
  ['route params before the guard', 'export async function POST(req: Request, { params }: P) { const { id } = await params; return jsonResult(async () => { const { body } = await readUpload(req, rule); return [id, body]; }); }'],
  ['guard first inside try', 'export async function POST(req: Request) { try { const { body } = await readUpload(req, rule); return Response.json(body); } catch { return new Response(); } }'],
])('gate permits %s', (_, code) => {
  expect(checkWriteGuards(code)).toEqual([]);
});

// Spec Monatsbericht §2.1 (Befund 5): die eine Ausnahme ohne Sitzung bleibt eng. Sie importiert nur die erlaubten Namen, also aus dem Kern nur
// `unsubscribeMonthlyReport`; dass dieser Weg nur Schalter und Token des Kontos ändert, prüft der Route-Test.
test('the session-free unsubscribe route imports only what its exemption allows', () => {
  expect([...GUARD_EXEMPT].sort()).toEqual(['src/app/api/auth/[...all]/route.ts', MONTHLY_REPORT_UNSUBSCRIBE]);
  for (const [file, allowed] of Object.entries(EXEMPT_IMPORTS)) {
    const used = importsOf(readFileSync(file, 'utf8'), file);
    for (const [module, names] of Object.entries(used)) expect(allowed[module], `${file}: ${module}`).toEqual(expect.arrayContaining(names));
    expect(Object.keys(used).filter(m => !allowed[m])).toEqual([]);
  }
  expect(importsOf("import { a, b as c } from 'x';\nimport d, * as e from 'y';")).toEqual({ x: ['a', 'b'], y: ['default', '*'] });
});
