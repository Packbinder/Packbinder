// Only this test process reads the kill switch; production has no crash hooks.
import { acquireInstanceLock } from '../../src/core/db/lock';
import { openDatabase } from '../../src/core/db/client';
import { runMigrations } from '../../src/core/db/migrate';

async function main() {
const dir = process.argv[2];
if (process.argv[3] === 'hold') {
  // Handle bewusst verwerfen und GC erzwingen: Die Sperre muss bis release() oder Prozessende halten.
  await acquireInstanceLock(dir);
  await new Promise(resolve => setImmediate(resolve));
  globalThis.gc?.();
  process.send?.('ready');
  setInterval(() => {}, 1000);
} else {
  const db = await openDatabase(dir);
  const prepare = db.$client.prepare.bind(db.$client);
  db.$client.prepare = ((source: string) => {
    const statement = prepare(source);
    const run = statement.run.bind(statement);
    statement.run = (...params: unknown[]) => {
      const result = run(...params);
      if (source.trim() === process.env.PACKBINDER_TEST_KILL_AFTER) process.kill(process.pid, 'SIGKILL');
      return result;
    };
    return statement;
  }) as typeof db.$client.prepare;
  await runMigrations(db, { migrationsDir: process.argv[3] });
  throw new Error('Kill switch did not fire');
}

}
void main();
