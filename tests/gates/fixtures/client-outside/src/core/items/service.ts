import type { Db } from '../../../../../../../src/core/db/client';

export function countEverything(db: Db) {
  return db.$client.prepare('SELECT count(*) AS n FROM user').get();
}
