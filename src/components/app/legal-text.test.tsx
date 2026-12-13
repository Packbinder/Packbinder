import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { LegalText } from './legal-text';

test('legal text renders as text: markup is escaped, line breaks stay', () => {
  const html = renderToStaticMarkup(<LegalText text={'Max Muster\nStraße 1\n\n<b>fett</b><script>alert(1)</script>'} />);
  expect(html).toContain('Max Muster\nStraße 1\n\n&lt;b&gt;fett&lt;/b&gt;&lt;script&gt;');
  expect(html).not.toMatch(/<b>|<script>/);
  expect(html).toContain('whitespace-pre-line');
});
