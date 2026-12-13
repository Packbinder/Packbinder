import { fullModule } from '../ok-full';
// Deliberately untyped: contract validator must report every problem, not throw on the first one.
export const brokenModule = {
  manifest: { ...fullModule.manifest, priceKeys: {}, sealedCategories: { Dice: 'invalid' }, sources: [{ id: 'broken' }] },
  async *load() { yield { type: 'card', variants: ['unknown'], origin: { nameEn: 'unknown' } }; },
};
