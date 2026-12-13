import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Input } from './input';

test.each(['0,00 €', 'z. B. 042', 'Set wählen'])('placeholder %s stays muted and normal weight on the background', placeholder => {
  const html = renderToStaticMarkup(<Input placeholder={placeholder} className="text-section font-semibold" />);
  const classes = html.match(/class="([^"]*)"/)![1].split(' ');
  expect(classes).toContain('bg-background');
  expect(classes).toContain('placeholder:text-muted-foreground');
  expect(classes).toContain('placeholder:font-normal');
  expect(classes).not.toContain('placeholder:text-card-foreground');
  expect(classes.filter(cls => cls.startsWith('placeholder:font-'))).toEqual(['placeholder:font-normal']);
});
