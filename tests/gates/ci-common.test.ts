import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { builds, credentialViolations, foreignTriggersOnSelfHosted, parseWorkflow, pinViolations, runs, withoutPull, workflowFiles } from './ci-common-rules';

// Gemeinsame Sicherheitsregeln über alle Workflows unter .github/workflows/ (privat zusätzlich die Spiegel-CI unter mirror/overlay/).
// Die Prüfungen des privaten Release-Wegs stehen in ci-release.test.ts und ci-supply.test.ts.
const files = workflowFiles();
const sources = files.map(file => [file, readFileSync(file, 'utf8')] as const);

test('there is a CI workflow to check', () => {
  expect(files).toContain('.github/workflows/ci.yml');
});

test('every action is pinned to a commit SHA with its version as comment', () => {
  for (const [file, source] of sources) {
    expect(source.split('\n').filter(l => /^\s*(?:-\s+)?uses:/.test(l)).length, file).toBeGreaterThan(0);
    expect(pinViolations(source), file).toEqual([]);
  }
});
const PINNED = `on: push
jobs:
  a:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
`;
test('negative: an action pinned by tag or without version comment', () => {
  expect(pinViolations(PINNED)).toEqual([]);
  expect(pinViolations(PINNED.replace(/setup-node@\S+ # v7\.1\.0/, 'setup-node@v7.1.0')))
    .toEqual(['Zeile ohne SHA und Versionskommentar: - uses: actions/setup-node@v7.1.0', 'a/actions/setup-node@v7.1.0: actions/setup-node@v7.1.0']);
  expect(pinViolations(PINNED.replace(' # v7.1.0', ''))).toHaveLength(1);
});

test('every image build in a workflow pulls the base image fresh', () => {
  for (const [file, source] of sources) expect(withoutPull(runs(parseWorkflow(source))), file).toEqual([]);
});
test('negative: a build without --pull, also on a continued line', () => {
  expect(withoutPull('docker build -q -t "$tag" .')).toHaveLength(1);
  expect(withoutPull('docker buildx build --platform linux/arm64 --load \\\n  --pulled-label x \\\n  -t img .')).toHaveLength(1);
  expect(withoutPull('docker build \\\n  --pull \\\n  -t img .')).toEqual([]);
  // Mehrplattform-Listen aus fertigen Digests bauen nichts.
  expect(builds('docker buildx imagetools create -t a b c')).toEqual([]);
});

test('no workflow with a self-hosted job can be triggered by outsiders', () => {
  for (const [file, source] of sources) expect(foreignTriggersOnSelfHosted(source), file).toEqual([]);
});
const SELF_HOSTED = 'on:\n  push:\njobs:\n  a:\n    runs-on: [self-hosted, linux, x64]\n    steps:\n      - run: true\n';
test('negative: pull_request, issue_comment or a list trigger on a self-hosted job is caught', () => {
  expect(foreignTriggersOnSelfHosted(SELF_HOSTED)).toEqual([]);
  expect(foreignTriggersOnSelfHosted(SELF_HOSTED.replace(/^on:\n/m, 'on:\n  pull_request:\n'))).toEqual(['pull_request']);
  expect(foreignTriggersOnSelfHosted(SELF_HOSTED.replace(/^on:\n/m, 'on:\n  issue_comment:\n    types: [created]\n'))).toEqual(['issue_comment']);
  expect(foreignTriggersOnSelfHosted(SELF_HOSTED.replace(/^on:\n {2}push:\n/m, 'on: [push, pull_request_target]\n'))).toEqual(['pull_request_target']);
  // Ohne eigenen Runner ist derselbe Trigger kein Befund.
  expect(foreignTriggersOnSelfHosted(SELF_HOSTED.replace(/^on:\n/m, 'on:\n  pull_request:\n').replace('[self-hosted, linux, x64]', 'ubuntu-24.04'))).toEqual([]);
});

test('checkout credentials are removed right after their one use', () => {
  for (const [file, source] of sources) expect(credentialViolations(parseWorkflow(source)), file).toEqual([]);
});
const KEPT = `jobs:
  a:
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          path: .data
          persist-credentials: true
      - name: Fetch
        run: git -C .data fetch
      - name: Remove credentials
        if: always()
        run: git config --file .data/.git/config --unset-all core.sshCommand
      - name: Build
        run: docker build --pull .
`;
test('negative: credentials kept on the main checkout, cleanup missing or conditional, or a later use', () => {
  expect(credentialViolations(parseWorkflow(KEPT))).toEqual([]);
  expect(credentialViolations(parseWorkflow(KEPT.replace('          path: .data\n', '')))).toEqual(['a/actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1: Zugangsdaten ohne eigenen path']);
  expect(credentialViolations(parseWorkflow(KEPT.replace('.data/.git/config', 'other/.git/config')))).toEqual(['a/actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1: Entfernen nicht im übernächsten Schritt']);
  expect(credentialViolations(parseWorkflow(KEPT.replace('if: always()', 'if: success()')))).toEqual(['a/Remove credentials: Bedingung success()']);
  expect(credentialViolations(parseWorkflow(KEPT.replace('if: always()\n', 'if: always()\n        continue-on-error: true\n')))).toEqual(['a/Remove credentials: continue-on-error']);
  expect(credentialViolations(parseWorkflow(KEPT.replace('docker build --pull .', 'git -C .data fetch')))).toEqual(['a/Build: nutzt .data']);
  // persist-credentials fehlt: actions/checkout behält die Zugangsdaten dann standardmäßig.
  expect(credentialViolations(parseWorkflow(PINNED.replace('        with:\n          persist-credentials: false\n', '')))).toHaveLength(1);
});
