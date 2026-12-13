import { expect, test } from 'vitest';
import { routing } from './routing';
test('registration and email confirmation use the specified locale paths', () => {
  expect(routing.pathnames['/register']).toEqual({ de: '/registrieren', en: '/sign-up' });
  expect(routing.pathnames['/verify']).toEqual({ de: '/bestaetigen', en: '/verify' });
});
