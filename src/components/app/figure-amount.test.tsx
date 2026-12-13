import type { EffectCallback } from 'react';
import { afterEach, expect, test, vi } from 'vitest';

const layout = vi.hoisted(() => ({ refs: [] as unknown[], cleanup: undefined as ReturnType<EffectCallback> }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: () => ({ current: layout.refs.shift() }),
  useLayoutEffect: (effect: EffectCallback) => { layout.cleanup = effect(); },
}));
import { FigureAmount } from './figure-amount';

afterEach(() => { layout.cleanup?.(); vi.unstubAllGlobals(); });
test.each([[150.75, 'figure'], [160, 'title']] as const)('subpixel layout: %s px uses %s', (width, expected) => {
  const amount = { dataset: { fit: '' }, getBoundingClientRect: () => ({ width }) };
  const outer = { clientWidth: 150, getBoundingClientRect: () => ({ width: 150.75 }) };
  layout.refs = [outer, amount];
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('document', { fonts: { ready: Promise.resolve() } });
  FigureAmount({ children: '25,00 €' });
  expect(amount.dataset.fit).toBe(expected);
});
