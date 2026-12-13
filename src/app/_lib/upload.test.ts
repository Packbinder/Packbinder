import { expect, test } from 'vitest';
import { readLimited } from './upload';

// Security-Check TCG-5: `idleMs` beendet einen Strom, zwischen dessen Teilen zu lange nichts kommt; ein stetiger Strom läuft durch.
const stream = (parts: number, gapMs: number, hangAfter = false) => new ReadableStream<Uint8Array>({
  async start(controller) {
    for (let i = 0; i < parts; i++) { controller.enqueue(new Uint8Array([i])); await new Promise(r => setTimeout(r, gapMs)); }
    if (!hangAfter) controller.close();
  },
});
test('a stalled stream ends with REQUEST_TIMEOUT; a steady one is read completely', async () => {
  await expect(readLimited(stream(1, 0, true), 100, { idleMs: 50 })).rejects.toMatchObject({ body: { code: 'REQUEST_TIMEOUT' } });
  expect([...await readLimited(stream(5, 20), 100, { idleMs: 200 })]).toEqual([0, 1, 2, 3, 4]);
});
