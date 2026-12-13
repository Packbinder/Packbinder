import { fork } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';

export function spawnDatabaseProcess(dir: string, mode: string, killAfter?: string) {
  const child = fork(resolve('tests/helpers/kill-during-migration.ts'), [dir, mode], {
    execArgv: ['--expose-gc', '--import', 'tsx'],
    env: { ...process.env, PACKBINDER_TEST_KILL_AFTER: killAfter },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = '';
  child.stderr?.on('data', chunk => { stderr += chunk; });
  const exited = once(child, 'exit');
  const ready = new Promise<void>((resolve, reject) => {
    child.once('message', () => resolve());
    child.once('error', reject);
    child.once('exit', () => reject(new Error(`Child exited before ready: ${stderr}`)));
  });
  // Migration children intentionally never send ready.
  void ready.catch(() => {});
  return { child, ready, exited };
}
