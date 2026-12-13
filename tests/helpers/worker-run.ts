import { randomUUID } from 'node:crypto';

// globalSetup der Vitest-Configs: eine Kennung je Lauf, damit `buildTestWorker` den Test-Worker einmal je Lauf baut statt je Datei.
export default function setup(): void {
  process.env.PACKBINDER_TEST_RUN ??= randomUUID();
}
