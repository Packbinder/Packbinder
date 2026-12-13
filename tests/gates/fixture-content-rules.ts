const prohibited = /^(image|images|logo|symbol|pricing|price|prices|card_prices|set_price|cardmarket_price)$/i;
export function forbiddenContent(value: unknown, path = ''): string[] {
  if (typeof value === 'string') return /https?:\/\/\S+\.(png|jpe?g|gif|webp|svg|avif)([?#]|$)/im.test(value) ? [`${path}: Bild-URL`] : [];
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => [...(prohibited.test(k) ? [`${path}.${k}: verboten`] : []), ...forbiddenContent(v, `${path}.${k}`)]);
  return [];
}
import ts from 'typescript';


const lorcanaName = /^(name|fullName|simpleName|nameEn|nameDe|baseName|subname|version|set_name)$/i;
const lorcanaText = /^(desc|text|flavorText|abilities|story|fullText|fullTextSections|effects|printed_rules_text|official_rules_text|official_rules_text_en)$/i;
function lorcanaContent(value: unknown, path = ''): string[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => [
    ...(lorcanaText.test(k) ? [`${path}.${k}: Kartentext verboten`] : []),
    ...(lorcanaName.test(k) && (typeof v !== 'string' || !v.startsWith('Synthetic')) ? [`${path}.${k}: Name nicht synthetisch`] : []),
    ...lorcanaContent(v, `${path}.${k}`),
  ]);
}
export function forbiddenFixtureSource(source: string, filename: string): string[] {
  const lorcana = filename.replaceAll('\\', '/').match(/modules\/games\/(lorcana|cyberpunk|yugioh)\/fixtures\//);
  if (filename.endsWith('.json')) { const value = JSON.parse(source); return [...forbiddenContent(value), ...(lorcana ? lorcanaContent(value) : [])]; }
  if (!/\.[cm]?[jt]sx?$/.test(filename)) return forbiddenContent(source);
  const errors: string[] = [];
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
  function visit(node: ts.Node) {
    if (ts.isStringLiteralLike(node)) errors.push(...forbiddenContent(node.text));
    if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
      const name = ts.isComputedPropertyName(node.name) ? node.name.expression : node.name;
      if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
        if (prohibited.test(name.text)) errors.push(`${name.text}: verboten`);
        if (lorcana && lorcanaText.test(name.text)) errors.push(`${name.text}: Kartentext verboten`);
        if (lorcana && lorcanaName.test(name.text) && (!ts.isPropertyAssignment(node) || !ts.isStringLiteralLike(node.initializer) || !node.initializer.text.startsWith('Synthetic'))) errors.push(`${name.text}: Name nicht synthetisch`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return errors;
}
