import { expect, test } from 'vitest';
import { safeNext } from './next-path';

test.each([
  ['/de/einstellungen', '/de/einstellungen'],
  ['/en/settings?tab=account', '/en/settings?tab=account'],
  ['/de', '/de'],
  ['/', '/'],
])('keeps the local path %s', (input, out) => { expect(safeNext(input)).toBe(out); });
test.each([
  ['//evil.example/de'], ['/\\evil.example'], ['https://evil.example/de'], ['de/settings'], ['/fr/x'], ['/api/auth/sign-out'],
  ['/de/../api'], [''], [null], [undefined], [['/de']], ['/de%2F%2Fevil'], ['/de\n'],
])('rejects %j', input => { expect(safeNext(input as string)).toBeNull(); });
