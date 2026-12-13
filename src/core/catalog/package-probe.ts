import { join } from 'node:path';
import { gameModules } from '../modules/games';
import { gameSources } from '../modules/sources';
import type { ProbeTarget } from '../modules/game-module';
import { createSourceFetcher, SourceFetchError, SourceNotAllowedError } from './fetch';
type ProbeError = { game: string; source: string; url: string; kind: 'schema' | 'http' | 'network' | 'json' | 'source' | 'unknown-game' | 'unsupported'; path: (string | number)[] };
export async function probeCatalog(opts: { games: string[]; cacheDir?: string; signal: AbortSignal; fetchImpl?: typeof fetch; sleep?: (ms: number, signal: AbortSignal) => Promise<void> }) {
  const errors: ProbeError[] = []; const games: string[] = [];
  // Share pacing and retry state across games, including sources used by several modules.
  const selected = [...new Set(opts.games)];
  const modules = gameModules();
  const sources = [...new Map(modules.filter(m => selected.includes(m.manifest.id)).flatMap(m => gameSources(m.manifest)).map(s => [s.id, s])).values()];
  const fetcher = createSourceFetcher({ sources, cacheDir: opts.cacheDir ?? join('.catalog-data', 'probe-cache'), version: '0.1.0', signal: opts.signal, fetchImpl: opts.fetchImpl, sleep: opts.sleep });
  const fetched = new Map<string, Promise<unknown>>();
  for (const game of selected) {
    opts.signal.throwIfAborted();
    const gameModule = modules.find(m => m.manifest.id === game);
    if (!gameModule) { errors.push({ game, source: '', url: '', kind: 'unknown-game', path: [] }); continue; }
    games.push(game);
    const check = async (target: ProbeTarget): Promise<unknown | null> => {
      const source = target.source ?? gameModule.manifest.primarySource; const path = target.path ?? [];
      const error = (kind: ProbeError['kind'], suffix: (string | number)[] = []) => errors.push({ game, source, url: target.url, kind, path: [...path, ...suffix] });
      try {
        opts.signal.throwIfAborted();
        const token = JSON.stringify([source, target.url]);
        let pending = fetched.get(token);
        if (!pending) { pending = fetcher.fetchJson(source, target.url); fetched.set(token, pending); }
        let value = await pending;
        for (const key of path) value = value && typeof value === 'object' ? (value as Record<string | number, unknown>)[key] : undefined;
        const parsed = target.schema.safeParse(value);
        if (!parsed.success) { for (const issue of parsed.error.issues) error('schema', issue.path.map(p => typeof p === 'number' ? p : String(p))); return null; }
        return parsed.data;
      } catch (e) {
        opts.signal.throwIfAborted();
        if (e instanceof SourceFetchError) error(e.status === null ? 'network' : e.status === 200 ? 'json' : 'http');
        else if (e instanceof SourceNotAllowedError) error('source');
        else throw e;
        return null;
      }
    };
    if (!gameModule.probeList) { errors.push({ game, source: gameModule.manifest.primarySource, url: '', kind: 'unsupported', path: [] }); continue; }
    const lists = Array.isArray(gameModule.probeList) ? gameModule.probeList : [gameModule.probeList];
    let list: unknown = null;
    for (const [index, target] of lists.entries()) {
      const value = await check(target); if (index === 0) list = value;
    }
    if (list !== null) await gameModule.probeSamples?.(list, { check, sampleSize: gameModule.probeSampleSize ?? 3 });
  }
  return { valid: errors.length === 0, games, errors };
}
