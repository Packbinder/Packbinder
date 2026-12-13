import { expect, test } from 'vitest';
import { numberOrder } from './number-order';

test('card numbers sort by prefix, then numerically, then print suffix; missing numbers last', () => {
  const numbers = ['10', '2', '1a', '1', 'TG02', 'TG10', 'SV1', 'ID7', null, '001'];
  const sorted = [...numbers].sort((a, b) => (numberOrder(a) < numberOrder(b) ? -1 : numberOrder(a) > numberOrder(b) ? 1 : 0));
  expect(sorted).toEqual(['1', '001', '1a', '2', '10', 'ID7', 'SV1', 'TG02', 'TG10', null]);
});

test('values without digits keep their own text as prefix', () => {
  expect(numberOrder('★') > numberOrder('A1')).toBe(true);
  expect(numberOrder('id12')).toBe(numberOrder('ID12'));
});
