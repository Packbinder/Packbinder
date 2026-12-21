import type { LoaderContext } from '../../../../src/core/modules/game-module';
import { moduleContext } from '../../../../tests/helpers/module-context';
import responses from './responses.json';
import recording from './recording.json';
export function fixture() {
  const data = structuredClone(responses);
  // Fixture labels are synthetic. Only this adapter maps category indices to the source vocabulary.
  for (const p of data['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_19.json'].products) p.categoryName = recording.categories[Number(p.categoryName.split(' ').at(-1))];
  return data;
}
export function fixtureContext(): LoaderContext { return moduleContext(fixture()).ctx; }
