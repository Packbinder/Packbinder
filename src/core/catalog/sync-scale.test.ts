import { afterEach, beforeAll, test, vi } from 'vitest';
import { BUILD_WORKER_MS, buildTestWorker, expectResponsiveCatalogSync } from '../../../tests/helpers/catalog-worker';
import { useCleanup, useTmpDir } from '../../../tests/helpers/tmp';
import { scaled } from '../../../tests/helpers/time';

const tmp = useTmpDir(); const cleanup = useCleanup();
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
beforeAll(buildTestWorker, BUILD_WORKER_MS);
// Retain the original bulk workload and latency limits in the selective scale gate.
test('20000-card worker permits foreground requests and drains on cancellation', async () => {
  await expectResponsiveCatalogSync(20000, tmp, cleanup);
}, scaled(120_000));
