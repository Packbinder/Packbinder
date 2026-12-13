import ts from 'typescript';
type Ids = { manifest: { id: string; sources: Record<string, unknown>; variants: { id: string }[] } };
export function checkGameKnowledge(code: string, modules: readonly Ids[], sources: readonly { id: string; images?: { hosts: readonly string[] } }[] = []): string[] {
  // Bild-Hosts der Module stehen nur im Modul (Spec Bilder B1c), auch nicht als Teil einer URL.
  const hosts = sources.flatMap(s => s.images?.hosts ?? []);
  const forbidden = new Set([...sources.map(s => s.id), ...modules.flatMap(m => [m.manifest.id, ...Object.keys(m.manifest.sources), ...m.manifest.variants.map(v => v.id)])]);
  const errors: string[] = [];
  function visit(node: ts.Node) {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && forbidden.has(node.text)) errors.push(node.text);
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) errors.push(...hosts.filter(h => node.text.includes(h)));
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile('core.ts', code, ts.ScriptTarget.Latest, true)); return errors;
}
