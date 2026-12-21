import type { LoaderContext } from '../../../../src/core/modules/game-module';
import { moduleContext } from '../../../../tests/helpers/module-context';
import responses from './responses.json';
export function fixture() {
  const data = structuredClone(responses);
  // The recorder preserves source totals; the fixture has four distinct prints per set.
  const list = data['https://mtgjson.com/api/v5/SetList.json'];
  list.data = list.data.filter(s => s.code !== 'PLST');
  return data;
}
export function fixtureContext(): LoaderContext { return moduleContext(fixture()).ctx; }
