import { modules } from '../../../modules/games';
import { fullModule } from '../../../tests/contract/fixtures/ok-full';
import type { GameModule } from './game-module';
export function gameModules(): readonly GameModule[] {
  return process.env.PACKBINDER_TEST_MODULES === '1' ? [...modules, fullModule] : modules;
}
