import type { LoaderContext } from '../../../../src/core/modules/game-module';
import { moduleContext } from '../../../../tests/helpers/module-context';
import responses from './responses.json';
import recording from './recording.json';
export function fixture() {
  const d=structuredClone(responses);
  for(const p of d['https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_23.json'].products)p.categoryName=recording.categories[Number(p.categoryName.split(' ').at(-1))];
  return d;
}
export function fixtureContext(): LoaderContext { return moduleContext(fixture()).ctx; }
