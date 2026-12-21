import type { LoaderContext } from '../../../../src/core/modules/game-module';
import { moduleContext } from '../../../../tests/helpers/module-context';
import { galleryUrl, GALLERY_PAGE } from '../loader';
import responses from './responses.json';
import cards from './cards.json';
export type Page = { data: Record<string, unknown>[]; metadata: { totalItems: number } };
export const fixture = () => structuredClone({ ...responses, ...cards }) as Record<string, unknown>;
/** Both pages on the first page with the true total: a complete snapshot. */
export function complete(extra: Record<string, unknown>[] = []) {
  const d = fixture(); const a = d[galleryUrl(0)] as Page; const b = d[galleryUrl(GALLERY_PAGE)] as Page;
  a.data.push(...b.data, ...extra); a.metadata.totalItems = a.data.length; delete d[galleryUrl(GALLERY_PAGE)]; return d;
}
export function fixtureContext(): LoaderContext { return moduleContext(complete()).ctx; }
