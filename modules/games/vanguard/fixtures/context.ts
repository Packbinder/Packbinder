import type { LoaderContext } from '../../../../src/core/modules/game-module';
import { moduleContext } from '../../../../tests/helpers/module-context';
import responses from './responses.json';
export function fixtureContext(): LoaderContext { return moduleContext(responses).ctx; }
