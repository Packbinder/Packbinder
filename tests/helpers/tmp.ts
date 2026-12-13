import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';

export function useTmpDir(): () => string {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  });
  return () => {
    const directory = mkdtempSync(join(tmpdir(), 'packbinder-test-'));
    directories.push(directory);
    return directory;
  };
}

export function useCleanup() {
  const callbacks: (() => unknown | Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const cleanup of callbacks.splice(0).reverse()) await cleanup();
  });
  return (cleanup: () => unknown | Promise<unknown>) => { callbacks.push(cleanup); };
}
