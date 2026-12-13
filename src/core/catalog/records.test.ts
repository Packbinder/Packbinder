import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { canonicalHash } from './records';

test('canonical hashes keep JSON omission, numeric property order and source key sorting', () => {
  const text = '{"2":"two","10":"ten","cards":[null,{"a":1,"z":2}],"keys":[{"externalId":"a","source":"s"},{"externalId":"b","source":"s"}],"name":"Synthetic","nil":null}';
  const value = { name: 'Synthetic', nil: null, absent: undefined, keys: [{ source: 's', externalId: 'b' }, { source: 's', externalId: 'a' }], cards: [undefined, { z: 2, a: 1 }], 10: 'ten', 2: 'two' };
  expect(canonicalHash(value)).toBe(createHash('sha256').update(text).digest('hex'));
});
