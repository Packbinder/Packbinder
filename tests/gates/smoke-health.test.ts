import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const source = readFileSync('scripts/smoke.sh', 'utf8');
// Execute the actual detached docker runs with a shell double; no image or Docker daemon needed.
const starts = source.replace(/\\\n/g, ' ').split('\n').filter(line => /^\s*docker run -d /.test(line));
test.each(['linux/amd64', 'linux/arm64'])('smoke health overrides only apply to arm64: %s', platform => {
  const setup = source.slice(0, source.indexOf('[[ $(docker run'));
  const result = spawnSync('bash', ['-c', `
    exec 3>&1
    ${setup}
    trap - EXIT
    docker() { printf '%s\\n' "$*" >&3; }
    probe_volume=synthetic
    package_mode=on
    value=abc
    ${starts.join('\n')}
    printf 'wait=%s\\n' "${'$'}{health_wait:-120}"
  `, 'smoke-health', 'synthetic-image', platform], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  const runs = result.stdout.split('\n').filter(line => line.startsWith('run -d '));
  expect(runs).toHaveLength(starts.length);
  expect(runs.length).toBeGreaterThanOrEqual(6);
  for (const run of runs) {
    if (platform === 'linux/arm64') {
      expect(run).toContain('--health-timeout 20s --health-interval 10s --health-start-period 60s');
    } else expect(run).not.toContain('--health-');
  }
  expect(result.stdout).toContain(platform === 'linux/arm64' ? 'wait=240' : 'wait=120');
});
