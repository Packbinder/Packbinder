import type { LoaderContext } from '../../../../src/core/modules/game-module';
import { moduleContext } from '../../../../tests/helpers/module-context';
import responses from './responses.json';
import cards from './cards.json';
export const fixture = () => structuredClone({ ...responses, ...cards }) as Record<string, unknown>;
export function fixtureContext(): LoaderContext { return moduleContext(fixture()).ctx; }
