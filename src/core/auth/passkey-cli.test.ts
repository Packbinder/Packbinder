import { expect, test, vi } from 'vitest';
test('schema CLI derives the relying party from BASE_URL too', async () => {
  vi.stubEnv('BASE_URL', 'http://schema.example.test:4000/');
  try {
    const { auth } = await import('./cli-config');
    expect(auth.options.plugins?.find(p => p.id === 'passkey')).toMatchObject({ options: { rpID: 'schema.example.test', origin: 'http://schema.example.test:4000' } });
  } finally { vi.unstubAllEnvs(); }
});
