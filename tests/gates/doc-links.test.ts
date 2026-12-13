import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { anchors, brokenLinks, brokenLinksIn, docFiles, links } from '../helpers/doc-links';

// Dokumente, die es geben muss, im privaten Repo wie im öffentlichen Spiegel; fehlt eines, prüft das Gate am falschen Ort oder zu wenig.
const REQUIRED = [
  'AGENTS.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'README.md', 'README.de.md',
  'docs/entwickeln.md', 'docs/adr/0002-katalog-ids-und-zuordnungsmuster.md',
  'docs/architektur/addons-export.md', 'docs/architektur/bestand-wert.md', 'docs/architektur/bilder.md', 'docs/architektur/ideen.md',
  'docs/architektur/katalog.md', 'docs/architektur/konten.md', 'docs/architektur/oberflaeche.md', 'docs/architektur/paket.md',
  'docs/architektur/preise.md', 'docs/betrieb/registrierung.md', 'docs/betrieb/sicherung.md', 'docs/design/logo/README.md',
];

test('relative documentation links resolve to existing files and anchors', () => {
  const files = docFiles('.');
  for (const file of REQUIRED) expect(files, file).toContain(file);
  expect(brokenLinksIn('.')).toEqual([]);
});
test('link extraction covers inline, reference, HTML and image links; examples are ignored', () => {
  expect(links('[a](a.md#one) ![b](b.svg) [c](<space file.md>)\n[x]: c.md\n<a href="d.html#id">x</a>\n`[skip](missing)`')).toEqual(['space file.md', 'a.md#one', 'b.svg', 'c.md', 'd.html#id']);
  expect(anchors('# Über uns (Test)\n# Über uns (Test)')).toEqual(new Set(['über-uns-test', 'über-uns-test-1']));
});

test('missing files and anchors fail; repeated headings and encoded spaces resolve', () => {
  const dir = mkdtempSync(join(tmpdir(), 'doc-links-'));
  try {
    const file = join(dir, 'index.md');
    writeFileSync(join(dir, 'target file.md'), '# Über uns\n# Über uns\n');
    writeFileSync(file, '[ok](<target file.md#über-uns-1>) [missing](absent.md) [anchor](target%20file.md#absent)');
    expect(brokenLinks(file)).toEqual([`${file}: absent.md (Datei fehlt)`, `${file}: target%20file.md#absent (Anker fehlt)`]);
    // Mit Wurzel: Meldungen relativ zur Wurzel, so prüft der Spiegel seinen Baum.
    expect(brokenLinksIn(dir, ['index.md'])).toEqual(['index.md: absent.md (Datei fehlt)', 'index.md: target%20file.md#absent (Anker fehlt)']);
    expect(existsSync(join(dir, 'docs'))).toBe(false);
    expect(docFiles(dir)).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
