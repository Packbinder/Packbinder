import type { LoaderContext } from '../modules/game-module';
import type { SourceKey } from './records';
import { SourceFetchError } from './fetch';

// Only individual records opt into skipping. Lists keep their fail-fast behavior.
export async function fetchRecord<T>(ctx: LoaderContext, key: SourceKey, setKey: SourceKey, load: () => Promise<T>): Promise<{ value: T } | null> {
  if (ctx.budget?.sourceStopped(key.source)) return null;
  try { return { value: await load() }; }
  catch (error) {
    ctx.signal.throwIfAborted();
    if (!(error instanceof SourceFetchError) || !error.retryable || error.consecutiveFailures >= 10) throw error;
    ctx.log(JSON.stringify({ unavailable: { ...key, reason: error.status === null ? 'network' : error.status === 429 ? 'rate-limit' : 'server' }, setKey }));
    return null;
  }
}
