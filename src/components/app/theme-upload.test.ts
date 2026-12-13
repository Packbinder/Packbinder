import { expect, test } from 'vitest';
import { THEME_FILE_MAX_BYTES } from '@/core/themes/format';
import { uploadThemeFile } from './theme-upload';

const reply = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
test('a file above 16 KiB is never sent', async () => {
  let sent = false;
  const result = await uploadThemeFile(new File([new Uint8Array(THEME_FILE_MAX_BYTES + 1)], 't.json'), 'scope', (async () => { sent = true; return new Response('{}'); }) as unknown as typeof fetch);
  expect(result).toEqual({ ok: false, code: 'THEME_TOO_LARGE' });
  expect(sent).toBe(false);
});
test('the raw file goes as application/json; only codes and known fields come back', async () => {
  let init: RequestInit | undefined;
  const ok = await uploadThemeFile(new File(['{}'], 't.json'), 'scope-a', (async (_url: string, i: RequestInit) => { init = i; return new Response(JSON.stringify({ ok: true, data: { id: 'x', warnings: [], extra: '<b>' } })); }) as unknown as typeof fetch);
  expect(ok).toEqual({ ok: true, data: { id: 'x', warnings: [] } });
  expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
  expect(new Headers(init?.headers).get('x-packbinder-scope')).toBe('scope-a');
  expect(await uploadThemeFile(new File(['{}'], 't.json'), 'scope-a', reply({ ok: false, code: 'THEME_INVALID' }))).toEqual({ ok: false, code: 'THEME_INVALID' });
  expect(await uploadThemeFile(new File(['{}'], 't.json'), 'scope-a', reply({ ok: false, code: 'raw <b>text</b>' }))).toEqual({ ok: false, code: 'unknown' });
});
