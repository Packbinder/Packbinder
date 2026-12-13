import { expect, test } from 'vitest';
import { privacyCookie } from './privacy';

test('the cookie lasts a year with SameSite=Lax and is removed on the way out', () => {
  expect(privacyCookie(true)).toBe('pb-privacy=1; Path=/; Max-Age=31536000; SameSite=Lax');
  expect(privacyCookie(false)).toBe('pb-privacy=; Path=/; Max-Age=0; SameSite=Lax');
});
