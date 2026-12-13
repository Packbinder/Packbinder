import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmod, lstat, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const exists = (path: string) => lstat(path).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e; });

// Ohne GIT_*: GIT_DIR, GIT_WORK_TREE oder GIT_CEILING_DIRECTORIES könnten den Worktree verbergen.
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: 'C' };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  return env;
}
function git(cwd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  try { return { status: 0, stdout: execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv() }), stderr: '' }; }
  catch (error) {
    const e = error as { status?: number | null; stdout?: string; stderr?: string; code?: string };
    if (typeof e.status !== 'number') throw new Error(`git nicht ausführbar (${e.code ?? 'unbekannt'}); ohne Prüfung kein Schlüssel`);
    return { status: e.status, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** Bricht ab, wenn `file` in einem Git-Worktree läge, auch an ignorierter Stelle; ein Fehler von git bricht ebenfalls ab. */
async function assertOutsideGit(file: string) {
  let existing = dirname(file);
  while (!await exists(existing)) existing = dirname(existing);
  const top = git(await realpath(existing), ['rev-parse', '--show-toplevel']);
  if (top.status === 0) throw new Error(`--out liegt im Git-Repo ${top.stdout.trim()}; privaten Schlüssel außerhalb jedes Repos ablegen`);
  if (/not a git repository/.test(top.stderr)) return;
  throw new Error(`Git-Repo-Prüfung fehlgeschlagen: ${top.stderr.trim()}`);
}

/**
 * Erzeugt ein Ed25519-Paar für Katalog-Pakete (Plan M6 R5.1): `<name>.key` (PKCS8-PEM, 0600) und `<name>.pub`
 * (SPKI-PEM wie `catalog/keys/*.pub`). Überschreibt nichts, schreibt nie in einen Git-Worktree
 * (auch nicht an ignorierte Stellen) und gibt nur die Pfade zurück.
 */
export async function generateSigningKey(opts: { outDir: string; name: string }): Promise<{ publicKey: string; privateKey: string }> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(opts.name)) throw new Error('--name: nur Kleinbuchstaben, Ziffern und Bindestriche, z. B. catalog-signing-2026-10-31');
  const outDir = resolve(opts.outDir);
  const privateKey = join(outDir, `${opts.name}.key`); const publicKey = join(outDir, `${opts.name}.pub`);
  await assertOutsideGit(privateKey);
  for (const file of [privateKey, publicKey]) if (await exists(file)) throw new Error(`${file} existiert schon; kein Überschreiben`);
  const pair = generateKeyPairSync('ed25519', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  await mkdir(outDir, { recursive: true, mode: 0o700 });
  await writeFile(privateKey, pair.privateKey, { mode: 0o600, flag: 'wx' }); await chmod(privateKey, 0o600);
  try { await writeFile(publicKey, pair.publicKey, { mode: 0o644, flag: 'wx' }); }
  catch (error) { await rm(privateKey, { force: true }); throw error; }
  return { publicKey, privateKey };
}
