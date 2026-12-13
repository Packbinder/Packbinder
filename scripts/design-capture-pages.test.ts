import { expect, test } from 'vitest';
import { routing } from '../src/i18n/routing';
import { DESIGN_PAGES, captureArgs, captureDir, indexHtml, sitemapPaths } from './design-capture-pages';

const REQUIRED = ['overview', 'collection', 'add', 'catalog', 'review', 'settings-account', 'settings-admin', 'admin-components', 'add-sealed-empty', 'add-preview', 'sign-in', 'empty-collection', 'error'];

/** Deutsche Pfade aus `routing.ts` als Muster; `[param]` und `[...rest]` stehen für ein bzw. mehrere Segmente. */
const GERMAN = Object.values(routing.pathnames).map(entry => (typeof entry === 'string' ? entry : entry.de))
  .map(path => new RegExp('^/de' + (path === '/' ? '' : path.replace(/\[\.\.\.[^\]]+\]/g, '.+').replace(/\[[^\]]+\]/g, '[^/]+')) + '$'));

test('every page has a unique id, an expected element and a German path known to the router', () => {
  const ids = DESIGN_PAGES.map(page => page.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of REQUIRED) expect(ids, id).toContain(id);
  for (const page of DESIGN_PAGES) {
    expect(page.id, page.id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(page.expect.role, page.id).toMatch(/^[a-z]+$/);
    expect(page.expect.name.trim(), page.id).not.toBe('');
    const path = page.path.split('?')[0];
    expect(path === '/de' || path.startsWith('/de/'), page.id).toBe(true);
    expect(GERMAN.some(pattern => pattern.test(path)), `${page.id}: ${path}`).toBe(true);
  }
});

test('the expected element tells the pages apart: no two pages wait for the same element', () => {
  const keys = DESIGN_PAGES.map(page => `${page.account ?? ''}|${page.path}|${page.expect.role}|${page.expect.name}`);
  expect(new Set(keys).size).toBe(keys.length);
  const signals = DESIGN_PAGES.map(page => `${page.expect.role}|${page.expect.name}`);
  const doubled = signals.filter((signal, i) => signals.indexOf(signal) !== i);
  expect(doubled).toEqual([]);
});

test('sitemap: only local paths of the own host, in order, without duplicates', () => {
  const xml = '<urlset><url><loc>https://packbinder.com/de/</loc><xhtml:link href="https://packbinder.com/en/"/></url>'
    + '<url><loc>https://packbinder.com/en/</loc></url><url><loc>https://packbinder.com/de/</loc></url>'
    + '<url><loc>https://example.org/de/fremd/</loc></url><url><loc>https://packbinder.com/de/wissen/a&amp;b/</loc></url></urlset>';
  expect(sitemapPaths(xml)).toEqual(['/de/', '/en/', '/de/wissen/a&b/']);
  expect(() => sitemapPaths('<urlset></urlset>')).toThrow('Sitemap ohne Seiten');
});

test('arguments: --only, --site and --density compact; unknown values abort', () => {
  expect(captureArgs([])).toEqual({ only: null, site: false, compact: false });
  expect(captureArgs(['--only', 'overview,collection', '--site', '--density', 'compact'])).toEqual({ only: ['overview', 'collection'], site: true, compact: true });
  expect(() => captureArgs(['--density', 'cosy'])).toThrow('--density');
  expect(() => captureArgs(['--only'])).toThrow('--only');
  expect(() => captureArgs(['--fast'])).toThrow('--fast');
});

test('index.html lists every page with its images side by side and escapes names', () => {
  const html = indexHtml([{ id: 'overview', files: ['1440-light.png', '390-dark.png'] }, { id: 'site-de-<x>', files: [] }]);
  expect(html).toContain('<img src="overview/1440-light.png"');
  expect(html).toContain('<img src="overview/390-dark.png"');
  expect(html).toContain('site-de-&lt;x&gt;');
  expect(html).not.toContain('<x>');
  expect(html).toMatch(/^<!doctype html>/);
});

test('output directory: required and never inside the repository', () => {
  expect(() => captureDir(undefined, '/repo')).toThrow('DESIGN_CAPTURE_DIR fehlt');
  expect(() => captureDir('/repo/shots', '/repo')).toThrow('im Repo');
  expect(() => captureDir('/repo', '/repo')).toThrow('im Repo');
  expect(captureDir('/data/shots/vorher', '/repo')).toBe('/data/shots/vorher');
  expect(captureDir('/repo-shots', '/repo')).toBe('/repo-shots');
});
