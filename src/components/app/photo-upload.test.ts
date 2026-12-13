import { expect, test } from 'vitest';
import { scaledSize } from './photo-upload';

// Spec Bilder B4: der Browser verkleinert auf höchstens 1200 px an der längsten Kante, kleinere Fotos bleiben.
test('photos shrink to 1200 px on the longest edge and never grow', () => {
  expect(scaledSize(4000, 3000)).toEqual({ width: 1200, height: 900 });
  expect(scaledSize(3000, 4000)).toEqual({ width: 900, height: 1200 });
  expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
  expect(scaledSize(10000, 1)).toEqual({ width: 1200, height: 1 });
});
