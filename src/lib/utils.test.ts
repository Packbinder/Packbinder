import { expect, test } from 'vitest';
import { cn } from './utils';

test('a step of the type scale and a text colour stay side by side; two steps merge to the later one', () => {
  expect(cn('text-small', 'text-muted-foreground')).toBe('text-small text-muted-foreground');
  expect(cn('text-muted-foreground', 'text-figure')).toBe('text-muted-foreground text-figure');
  expect(cn('text-small', 'text-body')).toBe('text-body');
  expect(cn('text-foreground', 'text-muted-foreground')).toBe('text-muted-foreground');
});
