import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

// Link-Prüfer für Markdown und HTML (Gate doc-links, Prüfer des Spiegels): relative Links müssen auf vorhandene Dateien und Anker zeigen.

// GitHub heading IDs: punctuation disappears, repeated headings get a numeric suffix.
export function anchors(source: string): Set<string> {
  const found = new Set<string>();
  for (const match of source.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const base = match[1].toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, '').replace(/\s/g, '-');
    let id = base; let n = 0;
    while (found.has(id)) id = `${base}-${++n}`;
    found.add(id);
  }
  for (const match of source.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)) found.add(match[1]);
  return found;
}

/** Codeblöcke und Inline-Code enthalten Beispiele, keine Links. */
export const withoutCode = (source: string) => source.replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, '').replace(/`[^`\n]+`/g, '');

export function links(source: string): string[] {
  const text = withoutCode(source);
  return [
    ...text.matchAll(/\]\(<([^>]+)>\)/g),
    ...text.matchAll(/\]\(<?([^\s<>]*?(?:\([^)]*\)[^\s<>]*)?)>?(?:\s+"[^"]*")?\)/g),
    ...text.matchAll(/^\s*\[[^\]]+\]:\s*<?([^\s>]+)/gm),
    ...text.matchAll(/\b(?:href|src)=["']([^"']+)["']/g),
  ].map(m => m[1]);
}

/** Absoluter Zielpfad eines relativen Links ohne Anker, oder null für externe Links und reine Anker. */
export function linkTarget(file: string, href: string): string | null {
  if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return null;
  const path = href.split('#')[0];
  if (!path) return null;
  return resolve(dirname(file), decodeURIComponent(path.split('?')[0]));
}

export function brokenLinks(file: string): string[] {
  return links(readFileSync(file, 'utf8')).flatMap(href => {
    if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return [];
    const [path, fragment] = href.split('#');
    const target = resolve(dirname(file), decodeURIComponent(path.split('?')[0]) || '.');
    const destination = path ? target : resolve(file);
    if (!existsSync(destination)) return [`${file}: ${href} (Datei fehlt)`];
    if (fragment && statSync(destination).isFile() && /\.(md|html?)$/.test(destination) && !anchors(readFileSync(destination, 'utf8')).has(decodeURIComponent(fragment))) return [`${file}: ${href} (Anker fehlt)`];
    return [];
  });
}

/** Die geprüften Dokumente unter `root`, relativ zu `root`: alles unter `docs/` und die Dokumente der Wurzel. */
export function docFiles(root: string): string[] {
  return [...globSync('docs/**/*.{md,html}', { cwd: root }), ...globSync('{AGENTS,README*,CHANGELOG,CONTRIBUTING}.md', { cwd: root })].sort();
}

/** Kaputte Links in `files` (relativ zu `root`, Standard `docFiles`); die Meldungen nennen Pfade relativ zu `root`. */
export function brokenLinksIn(root: string, files = docFiles(root)): string[] {
  const absolute = resolve(root);
  return files.flatMap(file => brokenLinks(join(absolute, file)).map(message => relative(absolute, message.split(': ')[0]) + message.slice(message.indexOf(': '))));
}
