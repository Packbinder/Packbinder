import { sources } from '../../../modules/sources';
import { demoSources } from '../../../tests/helpers/demo-sources';
import type { GameManifest } from './game-manifest';
import type { SourceModule } from './source-module';
export function sourceModules(): readonly SourceModule[] {
  return process.env.VITEST || process.env.PACKBINDER_TEST_MODULES === '1' ? [...sources, ...demoSources] : sources;
}
export function gameSources(manifest: Pick<GameManifest, 'sources'>): readonly SourceModule[] {
  return Object.keys(manifest.sources).map(id => {
    const source = sourceModules().find(s => s.id === id);
    if (!source) throw new Error(`Unbekannte Quelle: ${id}`);
    return source;
  });
}
