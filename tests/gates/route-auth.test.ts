import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkRouteAuth, EXEMPT } from './route-auth-rules';

const AUTH_IMPORTS = `import { requireUser, requireAdmin } from '@/core/auth/context';
import { readUpload, readUploadToFile, download, imageResponse } from '@/app/_lib/upload';
`;

const files = globSync('src/app/**/route.ts');
const findings = files.flatMap(file => checkRouteAuth(readFileSync(file, 'utf8'), file).map(f => ({
  ...f, key: `${file.slice('src/app/'.length, -'/route.ts'.length)} ${f.method}`,
})));
const unguarded = findings.filter(f => f.kind === 'unknown' || !f.guarded).map(f => f.key);

test('the auth scan finds routes and handlers under src/app', () => {
  expect(files).toContain('src/app/api/health/route.ts');
  expect(files.length).toBeGreaterThan(10);
  expect(findings.length).toBeGreaterThan(10);
});

test('every route handler calls an auth helper or has a reason in EXEMPT', () => {
  expect(unguarded.filter(key => !Object.hasOwn(EXEMPT, key)), 'Handler ohne Auth-Helfer oder unbekannte Exportform: Helfer aufrufen oder mit Grund in EXEMPT einordnen').toEqual([]);
  for (const reason of Object.values(EXEMPT)) expect(reason.trim()).not.toBe('');
});

test('EXEMPT contains no stale entries', () => {
  expect(Object.keys(EXEMPT).filter(key => !unguarded.includes(key)), 'Veraltete Ausnahme: Route weg oder Auth-Helfer vorhanden').toEqual([]);
});

test.each([
  ['async function', 'export async function GET() { return new Response(); }'],
  ['sync function', 'export function DELETE() { return new Response(); }'],
  ['arrow', 'export const POST = async () => new Response();'],
  ['wrapper callback', 'export const PUT = wrap("x", async () => new Response());'],
  ['wrapper implementation', 'function impl() { return new Response(); } export const PATCH = wrap("x", impl);'],
  ['unrelated helper', 'function check() { requireUser(headers); } export function GET() { return parse(); }'],
  ['helper in another handler', 'export function GET() {} export function POST() { requireAdmin(headers); }'],
  ['local cycle', 'function a() { b(); } function b() { a(); } export function GET() { a(); }'],
  ['helper name only', 'export function GET() { return requireUser; }'],
])('auth gate rejects %s without an auth call', (_, code) => {
  expect(checkRouteAuth(AUTH_IMPORTS + code)[0]).toMatchObject({ kind: 'handler', guarded: false });
});

test.each([
  ['async function', 'export async function GET() { await requireUser(headers); }'],
  ['sync function in try/condition', 'export function DELETE() { try { if (requireAdmin(headers)) return ok(); } catch {} }'],
  ['arrow', 'export const POST = async () => { await readUpload(req, {}); };'],
  ['wrapper callback', 'export const PUT = wrap("x", async () => { await readUploadToFile(req, {}, dir); });'],
  ['wrapper implementation', 'function impl() { return download(req, file); } export const PATCH = wrap("x", impl);'],
  ['local implementation', 'const impl = () => imageResponse(req, load); export const GET = impl;'],
  ['async local helper', 'async function check() { return requireUser(headers); } export function GET() { return check(); }'],
  ['sync local helper after handler', 'export function GET() { check(); } function check() { requireAdmin(headers); }'],
  ['multiple local steps', 'const a = () => requireUser(headers); const b = async () => a(); export function GET() { b(); }'],
])('auth gate permits %s with an auth call', (_, code) => {
  expect(checkRouteAuth(AUTH_IMPORTS + code)).toEqual([expect.objectContaining({ kind: 'handler', guarded: true })]);
});

test.each([
  ['imported implementation', 'import { impl } from "./impl"; export const POST = wrap("x", impl);', ['POST']],
  ['direct imported implementation', 'import { impl } from "./impl"; export const GET = impl;', ['GET']],
  ['destructuring', 'export const { GET, POST } = handlers;', ['GET', 'POST']],
  ['renamed destructuring', 'export const { handler: GET } = handlers;', ['GET']],
  ['re-export', 'export { handler as GET, other as POST } from "./impl";', ['GET', 'POST']],
  ['local export list', 'function impl() {} export { impl as GET };', ['GET']],
  ['star export', 'export * from "./impl";', ['*']],
])('auth gate reports %s as unknown for every method', (_, code, methods) => {
  expect(checkRouteAuth(AUTH_IMPORTS + code)).toEqual(methods.map(method => expect.objectContaining({ kind: 'unknown', method })));
});

test('auth gate checks HEAD and OPTIONS', () => {
  expect(checkRouteAuth('export function HEAD() {} export const OPTIONS = () => {};')).toEqual([
    { kind: 'handler', method: 'HEAD', guarded: false }, { kind: 'handler', method: 'OPTIONS', guarded: false },
  ]);
  expect(checkRouteAuth(AUTH_IMPORTS + 'export function HEAD() { requireUser(headers); } export const OPTIONS = () => requireAdmin(headers);')).toEqual([
    { kind: 'handler', method: 'HEAD', guarded: true }, { kind: 'handler', method: 'OPTIONS', guarded: true },
  ]);
});

test('auth gate ignores non-handler exports', () => {
  expect(checkRouteAuth('export const runtime = "nodejs"; export { format } from "./format";')).toEqual([]);
});

test.each([
  ['helper call without import', 'export function GET() { requireUser(headers); }'],
  ['local download variable', 'const download = () => new Response(); export function GET() { return download(); }'],
  ['local helper function', 'function requireUser() {} export function GET() { requireUser(); }'],
  ['fake import', 'import { requireUser } from "./fake"; export function GET() { requireUser(); }'],
  ['wrong helper module', 'import { requireUser } from "@/app/_lib/upload"; export function GET() { requireUser(); }'],
  ['type-only import', 'import type { requireUser } from "@/core/auth/context"; export function GET() { requireUser(); }'],
  ['type-only specifier', 'import { type requireUser } from "@/core/auth/context"; export function GET() { requireUser(); }'],
  ['namespace import', 'import * as auth from "@/core/auth/context"; export function GET() { auth.requireUser(); }'],
  ['parameter shadows import', 'import { requireUser } from "@/core/auth/context"; export function GET(requireUser) { requireUser(); }'],
  ['nested parameter shadows import', 'import { requireUser } from "@/core/auth/context"; export function GET() { return wrap((requireUser) => requireUser()); }'],
  ['local variable shadows import', 'import { download } from "@/app/_lib/upload"; export function GET() { const download = () => new Response(); return download(); }'],
  ['local function shadows import', 'import { requireUser } from "@/core/auth/context"; export function GET() { function requireUser() {} requireUser(); }'],
  ['destructured variable shadows import', 'import { requireUser } from "@/core/auth/context"; export function GET() { const { requireUser } = fake; requireUser(); }'],
  ['destructured parameter shadows import', 'import { requireUser } from "@/core/auth/context"; export function GET({ check: requireUser }) { requireUser(); }'],
  ['upload auth bypass', 'export function GET() { return readUpload(req, { auth: () => ({ userId: "x" }) }); }'],
  ['file upload auth bypass', 'export function GET() { return readUploadToFile(req, { auth: fake }, dir); }'],
  ['upload auth method', 'export function GET() { return readUpload(req, { auth() { return fake; } }); }'],
  ['computed upload auth', 'export function GET() { return readUpload(req, { [key]: fake }); }'],
  ['upload auth fake import', 'import { requireAdmin as fake } from "./fake"; export function GET() { return readUpload(req, { auth: fake }); }'],
  ['upload rule spread', 'export function GET() { return readUpload(req, { ...rule }); }'],
  ['upload rule reference', 'export function GET() { return readUpload(req, rule); }'],
])('auth gate rejects %s', (_, code) => {
  // Die Bypass-Fälle verwenden echte Upload-Importe; andere Fälle liefern ihre Importe selbst.
  const imports = `import { readUpload, readUploadToFile } from '@/app/_lib/upload';\n`;
  expect(checkRouteAuth(imports + code)[0]).toMatchObject({ kind: 'handler', guarded: false });
});

test.each([
  ['aliased helper', 'import { requireUser as session } from "@/core/auth/context"; export function GET() { session(headers); }'],
  ['aliased upload', 'import { readUpload as upload } from "@/app/_lib/upload"; export function POST() { upload(req, {}); }'],
  ['relative helper', 'import { requireAdmin } from "../../../core/auth/context"; export function GET() { requireAdmin(headers); }'],
  ['relative upload', 'import { download } from "../../_lib/upload"; export function GET() { download(req, file); }'],
  ['upload with admin auth', 'import { readUpload } from "@/app/_lib/upload"; import { requireAdmin } from "@/core/auth/context"; export function POST() { readUpload(req, { auth: requireAdmin }); }'],
  ['file upload with aliased user auth', 'import { readUploadToFile } from "@/app/_lib/upload"; import { requireUser as session } from "@/core/auth/context"; export function POST() { readUploadToFile(req, { auth: session }, dir); }'],
])('auth gate permits %s from the actual module', (_, code) => {
  expect(checkRouteAuth(code, 'src/app/api/probe/route.ts')[0]).toMatchObject({ kind: 'handler', guarded: true });
});
