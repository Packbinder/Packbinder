import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { scaled } from '../tests/helpers/time';
import { checkRelease } from './release-check';

const changelog = `# Changelog

## [Unreleased]

## [0.2.0]

### Added

- Etwas Neues.

## [0.1.0] - 2026-11-01

Erste Version.

- Konten.

## [0.0.9]

### Added
`;

test('a stable version gets the full, minor, major and latest tags and its section as notes', () => {
  expect(checkRelease('v0.1.0', '0.1.0', changelog)).toEqual({
    version: '0.1.0', prerelease: false, tags: ['0.1.0', '0.1', '0', 'latest'], notes: 'Erste Version.\n\n- Konten.',
  });
});
test('a prerelease uses the section of its base version and gets only its own tag', () => {
  expect(checkRelease('v0.1.0-rc.1', '0.1.0-rc.1', changelog)).toEqual({
    version: '0.1.0-rc.1', prerelease: true, tags: ['0.1.0-rc.1'], notes: 'Erste Version.\n\n- Konten.',
  });
});
test('the section ends at the next level-two heading', () => {
  expect(checkRelease('v0.2.0', '0.2.0', changelog).notes).toBe('### Added\n\n- Etwas Neues.');
});
test.each([
  ['v0.2.0', '0.1.0', /v0\.1\.0/],
  ['0.1.0', '0.1.0', /v0\.1\.0/],
  ['v0.1.0-rc.1', '0.1.0', /v0\.1\.0/],
  ['v0.1', '0.1', /SemVer/],
  ['v01.0.0', '01.0.0', /SemVer/],
  ['v0.1.0+build.1', '0.1.0+build.1', /Build/],
  ['v0.3.0', '0.3.0', /fehlt/],
  ['v0.0.9', '0.0.9', /leer/],
])('tag %s with package version %s is rejected', (tag, version, message) => {
  expect(() => checkRelease(tag, version, changelog)).toThrow(message);
});
test('an empty Unreleased section does not count as content of the section above it', () => {
  expect(() => checkRelease('v1.0.0', '1.0.0', '## [1.0.0]\n\n## [Unreleased]\n- später\n')).toThrow(/leer/);
});

function cli(...args: string[]) {
  try {
    return { status: 0, stdout: execFileSync('pnpm', ['--silent', 'release:check', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (error) {
    const failure = error as { status: number; stderr: string };
    return { status: failure.status, stderr: failure.stderr };
  }
}
test('the command checks the repository package.json and CHANGELOG.md', () => {
  const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
  const ok = cli(`v${version}`);
  expect(ok.status).toBe(0);
  expect(JSON.parse(ok.stdout!)).toMatchObject({ version, notes: expect.stringMatching(/\S/) });
  const wrong = cli('v99.0.0');
  expect(wrong.status).toBe(1);
  expect(wrong.stderr).toMatch(/v99\.0\.0/);
  expect(cli().status).toBe(1);
}, scaled(30_000));
