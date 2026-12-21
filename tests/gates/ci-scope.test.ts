import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { useTmpDir } from '../helpers/tmp';

const tmp = useTmpDir(); const script = resolve('scripts/ci-scope.sh');
function repository() {
  const dir = tmp();
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.test');
  let revision = 0;
  function commit(path: string) {
    mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), String(++revision));
    git('add', '.'); git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', path);
  }
  commit('README.md'); commit('src/core/catalog/existing.ts');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD'); git('checkout', '-qb', 'topic');
  const raw = (event = 'push', ref = 'refs/heads/topic') => execFileSync('bash', [script], { cwd: dir, encoding: 'utf8', env: { ...process.env, GH_TOKEN: '', GITHUB_STEP_SUMMARY: '', GITHUB_EVENT_NAME: event, GITHUB_REF: ref } }).trim();
  // Bisherige Prüfungen vergleichen catalog und arm64; e2e prüfen eigene Tests.
  const scope = (event?: string, ref?: string) => raw(event, ref).split('\n').filter(l => !l.startsWith('nightly_skip=') && !l.startsWith('e2e=') && !l.startsWith('docs_only=')).join('\n');
  const e2e = (event?: string, ref?: string) => raw(event, ref).split('\n').find(l => l.startsWith('e2e='));
  return { dir, git, commit, scope, e2e, raw };
}
test('a README-only branch skips expensive gates even when main advanced in catalog code', () => {
  const r = repository(); r.git('checkout', '-q', 'main'); r.commit('src/core/catalog/upstream.ts');
  r.git('update-ref', 'refs/remotes/origin/main', 'HEAD'); r.git('checkout', '-q', 'topic'); r.commit('README.md');
  expect(r.scope()).toBe('catalog=false\narm64=false');
});
test('the entire branch counts, including catalog changes before the final README commit', () => {
  const r = repository(); r.commit('src/core/catalog/first.ts'); r.commit('README.md');
  expect(r.scope()).toBe('catalog=true\narm64=false');
});
// Nachprüfung #83: Der Speicherfall der Auth-Route steht in `test:memory`; ihre Abhängigkeiten lösen ihn aus.
test.each(['src/app/api/auth/[...all]/route.ts', 'src/core/auth/sign-in-limit.ts', 'src/app/_lib/upload.ts'])('%s runs the memory gate', path => {
  const r = repository(); r.commit(path); expect(r.scope()).toBe('catalog=true\narm64=false');
});
test.each(['src/core/catalog/a.ts', 'src/core/db/a.ts', 'src/core/pricing/import.ts', 'src/core/userdata/instance/pricing.ts', 'modules/a.ts', 'scripts/catalog-check.ts', 'package.json', 'pnpm-lock.yaml', 'vitest.config.ts', 'vitest.memory.config.ts', '.github/workflows/ci.yml', 'drizzle/a.sql', 'src/core/modules/a.ts', 'src/core/jobs/a.ts', 'src/core/images/products.ts', 'src/core/runtime.ts', 'src/core/config.ts', 'src/core/auth/critical.ts', 'src/core/auth/busy.ts', 'tests/helpers/demo-sources.ts', 'tests/helpers/catalog.ts', 'scripts/ci-scope.sh'])('catalog gate includes %s', path => {
  const r = repository(); r.commit(path); expect(r.scope()).toBe('catalog=true\narm64=false');
});
test.each(['rename', 'delete'])('catalog %s counts', operation => {
  const r = repository(); const old = join(r.dir, 'src/core/catalog/existing.ts');
  if (operation === 'rename') renameSync(old, join(r.dir, 'renamed.ts')); else rmSync(old);
  r.git('add', '-A'); r.git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', operation);
  expect(r.scope()).toBe('catalog=true\narm64=false');
});
test.each([['push', 'refs/tags/v0.1.0'], ['schedule', 'refs/heads/main'], ['workflow_dispatch', 'refs/heads/topic']])('%s %s runs both expensive gates', (event, ref) => {
  expect(repository().scope(event, ref)).toBe('catalog=true\narm64=true');
});
test('non-release tags still run catalog gates', () => {
  expect(repository().scope('push', 'refs/tags/probe')).toBe('catalog=true\narm64=true');
});
test('missing main or common history conservatively enables catalog gates', () => {
  const r = repository(); r.git('update-ref', '-d', 'refs/remotes/origin/main');
  expect(r.scope()).toBe('catalog=true\narm64=true');
  r.git('checkout', '--orphan', 'unrelated'); r.commit('unrelated'); r.git('update-ref', 'refs/remotes/origin/main', 'HEAD'); r.git('checkout', '-q', 'topic');
  expect(r.scope()).toBe('catalog=true\narm64=true');
});

test('an empty diff conservatively keeps all gates', () => {
  expect(repository().raw()).toBe('catalog=true\narm64=true\ne2e=true\ndocs_only=false');
});
test.each(['src/app/[locale]/page.tsx', 'src/components/app/x.tsx', 'messages/de.json', 'e2e/auth.spec.ts', 'src/core/auth/policy.ts', 'src/core/collection/a.ts', 'src/core/pricing/a.ts', 'src/core/exchange/a.ts', 'src/core/themes/a.ts', 'src/core/images/catalog.ts', 'next.config.ts', 'package.json', 'pnpm-lock.yaml', 'playwright.config.ts', 'scripts/e2e-ci.sh', 'src/proxy.ts', 'src/i18n/routing.ts', 'src/instrumentation.ts', 'src/core/userdata/instance/e2e-seed.ts', 'tests/helpers/e2e-data.ts', 'tests/contract/fixtures/ok-full/e2e.ts', 'tests/contract/fixtures/ok-full/index.ts', '.github/workflows/ci.yml'])('e2e gate includes %s', path => {
  const r = repository(); r.commit(path); expect(r.e2e()).toBe('e2e=true');
});
test.each(['README.md', 'docs/a.md', 'src/core/catalog/a.ts', 'modules/a.ts'])('e2e gate skips %s', path => {
  const r = repository(); r.commit(path); expect(r.e2e()).toBe('e2e=false');
});
test.each([['push', 'refs/tags/v0.1.0'], ['schedule', 'refs/heads/main'], ['workflow_dispatch', 'refs/heads/topic'], ['push', 'refs/tags/probe']])('%s %s runs e2e', (event, ref) => {
  expect(repository().e2e(event, ref)).toBe('e2e=true');
});
test('missing main runs e2e', () => {
  const r = repository(); r.git('update-ref', '-d', 'refs/remotes/origin/main');
  expect(r.e2e()).toBe('e2e=true');
});

test.each(['docs/spec.md', 'README.md', 'DESIGN.md', 'CHANGELOG.md', 'nested/notes.md', 'docs/figure.svg'])('documentation-only branch: %s', path => {
  const r = repository(); r.commit(path);
  expect(r.raw()).toBe('catalog=false\narm64=false\ne2e=false\ndocs_only=true');
});
test('main documentation push keeps the short regular run, using the previous commit', () => {
  const r = repository(); r.commit('src/core/catalog/new.ts'); r.commit('docs/note.md');
  expect(r.raw('push', 'refs/heads/main')).toBe('catalog=false\narm64=false\ne2e=false\ndocs_only=false');
});
test('main code push keeps amd64 checks but skips E2E and arm64', () => {
  const r = repository(); r.commit('src/app/page.tsx');
  expect(r.raw('push', 'refs/heads/main')).toBe('catalog=false\narm64=false\ne2e=false\ndocs_only=false');
  r.commit('src/core/catalog/new.ts');
  expect(r.raw('push', 'refs/heads/main')).toBe('catalog=true\narm64=false\ne2e=false\ndocs_only=false');
});
test.each(['schedule', 'workflow_dispatch', 'unknown'])('%s stays full even with docs-only diff', event => {
  const r = repository(); r.commit('docs/note.md');
  expect(r.raw(event, 'refs/heads/main')).toBe((event === 'schedule' ? 'nightly_skip=false\n' : '') + 'catalog=true\narm64=true\ne2e=true\ndocs_only=false');
});
test('release tags stay full with docs-only diff', () => {
  const r = repository(); r.commit('README.md');
  expect(r.raw('push', 'refs/tags/v1.0.0')).toBe('catalog=true\narm64=true\ne2e=true\ndocs_only=false');
});
test('runtime catalog license is not documentation-only', () => {
  const r = repository(); r.commit('catalog/LICENSE-DATA.md');
  expect(r.raw()).toBe('catalog=true\narm64=false\ne2e=false\ndocs_only=false');
});
test('a rename out of code into docs is not documentation-only', () => {
  const r = repository(); renameSync(join(r.dir, 'src/core/catalog/existing.ts'), join(r.dir, 'moved.md'));
  r.git('add', '-A'); r.git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'rename');
  expect(r.raw()).toContain('docs_only=false'); expect(r.scope()).toBe('catalog=true\narm64=false');
});
test('invalid main before revision keeps all gates', () => {
  const r = repository(); r.commit('README.md');
  const run = (extra: Record<string, string>) => execFileSync('bash', [script], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', ...extra } }).trim();
  expect(run({ GITHUB_EVENT_BEFORE: '0000000000000000000000000000000000000000' })).toBe('catalog=true\narm64=true\ne2e=true\ndocs_only=false');
});

test('a failed diff keeps all gates', () => {
  const r = repository(); r.commit('docs/note.md');
  const bin = join(r.dir, 'bin'); mkdirSync(bin);
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nif [ "$1" = diff ]; then exit 1; fi\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  expect(execFileSync('bash', [script], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/topic' } }).trim())
    .toBe('catalog=true\narm64=true\ne2e=true\ndocs_only=false');
});

// Site content must reach build/check/upload even when its only change is Markdown.
test.each(['site/src/content/legal/de/impressum.md', 'site/src/content/x.md', 'mirror/overlay/AGENTS.md', 'docs/design/logo/a-blaetter/favicon.svg', 'docs/design/logo/README.md'])('%s never selects documentation-only on branch or main', path => {
  const r = repository(); r.commit(path);
  for (const ref of ['refs/heads/topic', 'refs/heads/main']) {
    expect(r.raw('push', ref)).toBe('catalog=false\narm64=false\ne2e=false\ndocs_only=false');
  }
});
test('docs/x.md selects documentation-only on branches, but always the short regular run on main', () => {
  const r = repository(); r.commit('docs/x.md');
  expect(r.raw()).toBe('catalog=false\narm64=false\ne2e=false\ndocs_only=true');
  expect(r.raw('push', 'refs/heads/main')).toBe('catalog=false\narm64=false\ne2e=false\ndocs_only=false');
});

const sha = 'a'.repeat(40);
const success = { id: 8, head_sha: sha, event: 'schedule', head_branch: 'main', conclusion: 'success', status: 'completed' };
function nightly(runs: (typeof success)[], exit = 0, event = 'schedule', ref = 'refs/heads/main') {
  const dir = tmp();
  const summary = join(dir, 'summary');
  const run = runs[0];
  const row = run ? [run.id, run.event, run.head_branch, run.status, run.conclusion, run.head_sha].join('\t') : '';
  writeFileSync(join(dir, 'gh'), `#!/bin/bash
[[ "$1" == api && "$2" == 'repos/test/app/actions/workflows/ci.yml/runs?event=schedule&branch=main&status=success&per_page=1' ]] || exit 2
[[ $# == 4 && "$3" == --jq && "$4" == '.workflow_runs[0] | [.id, .event, .head_branch, .status, .conclusion, .head_sha] | @tsv' ]] || exit 2
echo '${row}'
exit ${exit}
`, { mode: 0o755 });
  const result = execFileSync('/bin/bash', [script], { cwd: dir, encoding: 'utf8', env: {
    NODE_ENV: 'test', PATH: event === 'schedule' ? dir : dir + ':' + process.env.PATH, GH_TOKEN: 'test', GITHUB_REPOSITORY: 'test/app', GITHUB_RUN_ID: '9',
    GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_STEP_SUMMARY: summary,
  } });
  if (event === 'schedule') {
    const line = readFileSync(summary, 'utf8').trim();
    expect(line).toContain(sha);
    if (runs[0]?.head_sha === 'b'.repeat(40)) {
      expect(line).toContain('b'.repeat(40));
    }
  }
  return result.trim().split('\n');
}
test('only the last successful main night with identical SHA skips everything except audit', () => {
  expect(nightly([success])).toEqual(['nightly_skip=true', 'catalog=false', 'arm64=false', 'e2e=false', 'docs_only=false']);
});
test.each([
  [], [{ ...success, head_sha: 'b'.repeat(40) }], [{ ...success, head_sha: '' }], [{ ...success, id: 9 }],
  [{ ...success, id: 10 }], [{ ...success, id: NaN }],
  [{ ...success, conclusion: 'failure' }], [{ ...success, conclusion: 'cancelled' }], [{ ...success, status: 'in_progress' }],
  [{ ...success, event: 'push' }], [{ ...success, head_branch: 'other' }],
].map(runs => ({ runs })))('uncertain or different night keeps full checks ($runs)', ({ runs }) => {
  expect(nightly(runs)).toEqual(['nightly_skip=false', 'catalog=true', 'arm64=true', 'e2e=true', 'docs_only=false']);
});
test('failed API even with matching output, other refs and manual runs never skip', () => {
  expect(nightly([success], 1)).toContain('nightly_skip=false');
  expect(nightly([success], 0, 'schedule', 'refs/heads/topic')).toContain('nightly_skip=false');
  for (const event of ['workflow_dispatch', 'push']) expect(nightly([success], 0, event)).not.toContain('nightly_skip=true');
});
