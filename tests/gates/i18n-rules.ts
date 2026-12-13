import ts from 'typescript';

// Gate „alle Texte in beiden Sprachen“: kein fester Text in JSX-Textknoten, String-Kindern und Text-Attributen.
export const TEXT_ATTRIBUTES = new Set(['aria-label', 'aria-description', 'aria-placeholder', 'aria-roledescription', 'aria-valuetext', 'title', 'placeholder', 'alt', 'label',
  // Text-Props der Bausteine (Dialoge, Aufklapper, Zeilenköpfe, Tabellen).
  'body', 'submit', 'summary', 'detail', 'meta', 'caption', 'description', 'hint', 'lead']);
const LETTER = /\p{L}/u;

function literalText(node: ts.Node | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map(s => s.literal.text)].join('');
  if (ts.isParenthesizedExpression(node)) return literalText(node.expression);
  if (ts.isConditionalExpression(node)) return [literalText(node.whenTrue), literalText(node.whenFalse)].filter(Boolean).join(' ') || null;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return [literalText(node.left), literalText(node.right)].filter(Boolean).join(' ') || null;
  // `a && 'Text'` rendert nur die rechte Seite, `a || 'Text'` und `a ?? 'Text'` beide.
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return literalText(node.right);
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) return [literalText(node.left), literalText(node.right)].filter(Boolean).join(' ') || null;
  return null;
}

export function checkHardcodedText(code: string, file = 'ui.tsx'): string[] {
  const errors: string[] = [];
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function visit(node: ts.Node) {
    if (ts.isJsxText(node) && LETTER.test(node.text)) errors.push(node.text.trim());
    if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      const text = literalText(node.expression);
      if (text && LETTER.test(text)) errors.push(text);
    }
    if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText(src))) {
      const init = node.initializer;
      const text = init && (ts.isStringLiteral(init) ? init.text : ts.isJsxExpression(init) ? literalText(init.expression) : null);
      if (text && LETTER.test(text)) errors.push(`${node.name.getText(src)}=${text}`);
    }
    // Auswahllisten und Reiter tragen ihre Beschriftung als `label` im Objekt.
    if (ts.isPropertyAssignment(node) && node.name.getText(src) === 'label') {
      const text = literalText(node.initializer);
      if (text && LETTER.test(text)) errors.push(`label:${text}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(src);
  return errors;
}

type Tree = { [k: string]: string | Tree };
export function flatten(tree: Tree, prefix = ''): Record<string, string> {
  return Object.fromEntries(Object.entries(tree).flatMap(([k, v]) => typeof v === 'string' ? [[prefix + k, v]] : Object.entries(flatten(v, `${prefix}${k}.`))));
}
// Argumente eines ICU-Texts, ohne die Fall-Schlüssel von plural/select.
export function icuArguments(text: string): string[] {
  return [...new Set([...text.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map(m => m[1]))].sort();
}
