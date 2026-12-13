// Only this test process reads the kill switch; production has no crash hooks.
import { resolve } from 'node:path';
import { createAuth } from '../../src/core/auth/auth';
import { withCritical } from '../../src/core/auth/critical';
import { loadConfig } from '../../src/core/config';
import { openDatabase } from '../../src/core/db/client';
import { runMigrations } from '../../src/core/db/migrate';
import { validBody } from './auth';

async function main() {
  const dir = process.argv[2];
  const db = await openDatabase(dir);
  await runMigrations(db, { migrationsDir: resolve('drizzle') });
  const prepare = db.$client.prepare.bind(db.$client);
  db.$client.prepare = ((source: string) => {
    const statement = prepare(source);
    const killAfterUserInsert = process.env.PACKBINDER_TEST_KILL_AFTER_USER_INSERT === '1' && /^insert into "user"/i.test(source.trim());
    for (const method of ['run', 'all', 'get'] as const) {
      const original = (statement[method] as (...params: unknown[]) => unknown).bind(statement);
      (statement as unknown as Record<string, unknown>)[method] = (...params: unknown[]) => {
        const result = original(...params);
        if (killAfterUserInsert) process.kill(process.pid, 'SIGKILL');
        return result;
      };
    }
    return statement;
  }) as typeof db.$client.prepare;
  const auth = createAuth({ db, config: loadConfig({ DATA_DIR: dir }), secret: 'k'.repeat(32), sendMail: null });
  await withCritical(() => auth.api.signUpEmail({ body: validBody('a@x.de') }));
  throw new Error('Kill switch did not fire');
}
void main();
