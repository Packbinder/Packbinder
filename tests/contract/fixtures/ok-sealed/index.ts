import type { GameModule } from '../../../../src/core/modules/game-module';
import { gameManifestSchema } from '../../../../src/core/modules/game-manifest';
export const sealedModule: GameModule = {
  manifest: gameManifestSchema.parse({ id: 'demo-sealed', kind: 'sealed', names: { de: 'Sealed', en: 'Sealed' }, sources: { cardmarket: { idGame: 998 } }, languages: ['en'], sealedCategories: { source: 'cardmarket', map: { Box: 'box_collection' } }, sealedPriceKeys: [{ source: 'cardmarket', field: 'trend' }], primarySource: 'cardmarket' }),
  async *load() { yield { type: 'sealed', nameEn: 'Box', editionNote: 'Edition', category: { source: 'cardmarket', value: 'Box' }, keys: [{ source: 'cardmarket', externalId: '200' }], priceKeys: [{ source: 'cardmarket', externalId: '200', field: 'trend' }], origin: { nameEn: 'cardmarket', editionNote: 'cardmarket', keys: 'cardmarket', category: 'packbinder', priceKeys: 'packbinder' } }; },
};
