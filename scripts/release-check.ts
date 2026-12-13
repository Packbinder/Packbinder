import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Release-Prüfung für Tags `v*` (docs/betrieb/ci.md, Abschnitt Release): Tag, package.json und CHANGELOG.md passen zusammen.
// SemVer 2.0.0 ohne Build-Metadaten: `+` ist in Image-Tags nicht erlaubt.
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;

export type Release = { version: string; prerelease: boolean; tags: string[]; notes: string };

export function checkRelease(tag: string, packageVersion: string, changelog: string): Release {
  if (tag !== `v${packageVersion}`) throw new Error(`Tag ${tag} passt nicht zu package.json: erwartet v${packageVersion}`);
  if (packageVersion.includes('+')) throw new Error(`Build-Metadaten sind in ${packageVersion} nicht erlaubt (Image-Tag)`);
  const match = SEMVER.exec(packageVersion);
  if (!match) throw new Error(`${packageVersion} ist keine SemVer-Version (X.Y.Z, Vorabversion etwa X.Y.Z-rc.1)`);
  const [, major, minor, patch, pre] = match;
  const base = `${major}.${minor}.${patch}`;
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex(line => line === `## [${base}]` || line.startsWith(`## [${base}] `));
  if (start < 0) throw new Error(`Abschnitt ## [${base}] fehlt in CHANGELOG.md`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const notes = lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
  if (!notes.split('\n').some(line => line.trim() && !line.startsWith('#'))) throw new Error(`Abschnitt ## [${base}] in CHANGELOG.md ist leer`);
  const prerelease = pre !== undefined;
  return { version: packageVersion, prerelease, tags: prerelease ? [packageVersion] : [base, `${major}.${minor}`, major, 'latest'], notes };
}

function main() {
  const tag = process.argv[2];
  if (!tag || process.argv.length !== 3) throw new Error('Aufruf: pnpm release:check <tag>');
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  console.log(JSON.stringify(checkRelease(tag, version, readFileSync('CHANGELOG.md', 'utf8'))));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { console.error((error as Error).message); process.exitCode = 1; }
}
