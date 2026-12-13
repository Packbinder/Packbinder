import type { AddonManifest } from './addon-manifest';
import type { AddonApi } from './public';
import type { AddonPage } from './page-model';
export type AddonJobContext = { now: Date; signal: AbortSignal; api?: AddonApi };
export type Addon = {
  manifest: AddonManifest;
  jobs: Record<string, (ctx: AddonJobContext) => Promise<unknown>>;
  pages?: Record<string, (api: AddonApi) => Promise<AddonPage>>;
};
export type AddonRow = Record<string, string | number | null>;
