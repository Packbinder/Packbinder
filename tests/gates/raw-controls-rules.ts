import ts from 'typescript';

// Gate „Hauskomponenten“: In src/components/app und src/app keine rohen Bedienelemente; dafür gibt es `Button`, `Input`, `Textarea`,
// `NativeSelect` und die Radio-Bausteine aus src/components/ui. Eingaben tragen ihren Typ mit, damit eine Ausnahme nur für diesen Typ gilt.
const RAW = new Set(['button', 'input', 'textarea', 'select']);

// Tags, die ein Ausdruck als String ergibt: Literal, beide Zweige einer Bedingung und, wenn bekannt, Bezeichner über Konstanten derselben Datei.
type Constants = Map<string, ts.Expression[]>;
function rawStrings(node: ts.Node | undefined, constants?: Constants, seen = new Set<string>()): string[] {
  if (!node) return [];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return RAW.has(node.text) ? [node.text] : [];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return rawStrings(node.expression, constants, seen);
  if (ts.isConditionalExpression(node)) return [...rawStrings(node.whenTrue, constants, seen), ...rawStrings(node.whenFalse, constants, seen)];
  if (ts.isIdentifier(node) && constants && !seen.has(node.text)) {
    seen.add(node.text);
    return (constants.get(node.text) ?? []).flatMap(value => rawStrings(value, constants, seen));
  }
  return [];
}

// Namen, die ein Ausdruck als Element einsetzt: der Bezeichner selbst, auch in den Zweigen einer Bedingung.
function elementNames(node: ts.Node | undefined): string[] {
  if (!node) return [];
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return elementNames(node.expression);
  if (ts.isConditionalExpression(node)) return [...elementNames(node.whenTrue), ...elementNames(node.whenFalse)];
  return [];
}

export function rawControls(code: string, file = 'ui.tsx'): string[] {
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  // Eine Konstante oder ein Standardwert zählt nur, wenn der Name als Element dient: `const type = 'button'` allein sind Daten.
  const asElement = new Set<string>();
  const isCreateElement = (node: ts.CallExpression) => /(^|\.)createElement$/.test(node.expression.getText(src));
  const asValue = (node: ts.JsxAttribute) => (node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer);
  const constants: Constants = new Map();
  (function collect(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, [...(constants.get(node.name.text) ?? []), node.initializer]);
    // Eine exportierte Konstante kann in einer anderen Datei zum Element werden, das sieht diese Datei nicht.
    if (ts.isVariableStatement(node) && node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) for (const declaration of node.declarationList.declarations) if (ts.isIdentifier(declaration.name)) asElement.add(declaration.name.text);
    if (ts.isExportDeclaration(node) && !node.moduleSpecifier && node.exportClause && ts.isNamedExports(node.exportClause)) for (const element of node.exportClause.elements) asElement.add((element.propertyName ?? element.name).text);
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) asElement.add(node.tagName.getText(src));
    if (ts.isJsxAttribute(node) && node.name.getText(src) === 'as') for (const name of elementNames(asValue(node))) asElement.add(name);
    if (ts.isCallExpression(node) && isCreateElement(node)) for (const name of elementNames(node.arguments[0])) asElement.add(name);
    ts.forEachChild(node, collect);
  })(src);
  function visit(node: ts.Node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && RAW.has(node.tagName.getText(src))) {
      const type = node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(src) === 'type');
      const value = type && ts.isJsxAttribute(type) && type.initializer && ts.isStringLiteral(type.initializer) ? type.initializer.text : null;
      found.push(node.tagName.getText(src) === 'input' && value ? `input[type=${value}]` : node.tagName.getText(src));
    }
    // Umwege um den Tag-Namen: `as` an einem Baustein, `createElement`, Konstante oder Standardwert mit dem Namen des Elements.
    if (ts.isJsxAttribute(node) && node.name.getText(src) === 'as') found.push(...rawStrings(asValue(node)));
    if (ts.isCallExpression(node) && isCreateElement(node)) found.push(...rawStrings(node.arguments[0]));
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name) && asElement.has(node.name.text)) found.push(...rawStrings(node.initializer, constants));
    if (ts.isExportAssignment(node)) found.push(...rawStrings(node.expression, constants));
    ts.forEachChild(node, visit);
  }
  visit(src);
  return found;
}

/** Wo das rohe Element nötig ist, je Datei und Element mit Grund. */
export const RAW_EXCEPTIONS: Record<string, Record<string, string>> = {
  'src/components/app/file-input.tsx': { 'input[type=file]': 'Dateiauswahl des Browsers, sichtbar ist die übersetzte Beschriftung' },
  'src/components/app/entry-photo.tsx': { 'input[type=file]': 'Dateiauswahl des Browsers, lädt sofort nach dem Wählen; sichtbar ist der eigene Knopf' },
  'src/components/app/theme-settings.tsx': { 'input[type=color]': 'Farbwähler des Browsers, nur für Eigene Farben' },
};

export function checkRawControls(files: Record<string, string>, exceptions = RAW_EXCEPTIONS): string[] {
  const errors: string[] = [];
  const found = Object.fromEntries(Object.entries(files).map(([file, code]) => [file, new Set(rawControls(code, file))]));
  for (const [file, tags] of Object.entries(found)) {
    for (const tag of tags) if (!exceptions[file]?.[tag]) errors.push(`${file}: rohes <${tag}>`);
  }
  // Eine Ausnahme ohne Fundstelle ist überholt und fliegt raus, sonst deckt sie später wieder rohe Elemente ab.
  for (const [file, tags] of Object.entries(exceptions)) {
    for (const tag of Object.keys(tags)) if (!found[file]?.has(tag)) errors.push(`${file}: Ausnahme <${tag}> ohne Fundstelle`);
  }
  return errors;
}
