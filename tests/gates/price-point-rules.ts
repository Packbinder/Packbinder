import ts from 'typescript';

// Gate price-point (Spec Preise §4.5/§8): `price_point` nur im Altadapter und im Umzug. Gezählt werden der Drizzle-Bezeichner
// `pricePoint` und jeder Text mit `price_point` (SQL); Kommentare zählen nicht.
export function checkPricePointAccess(code: string): string[] {
  const hits: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isIdentifier(node) && node.text === 'pricePoint') hits.push('pricePoint');
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && /\bprice_point\b/.test(node.text)) hits.push(`'${node.text}'`);
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile('file.ts', code, ts.ScriptTarget.Latest, true));
  return hits;
}
