import { expect, test } from 'vitest';
import robots from './robots';

// TCG-1: Keine Instanz will in Suchmaschinen stehen.
test('every crawler is sent away from everything', () => {
  expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
});
