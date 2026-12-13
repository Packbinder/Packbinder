import ts from 'typescript';

// Gate „Upload-Vertrag“ (Nachbesserung Schlussleser M5): Jeder schreibende Route-Handler unter src/app/api/ ruft
// `readUpload` (Sitzung, Herkunft, Kontokennung, Typ, Byte-Grenze) awaitet auf, bevor er etwas zurückgibt oder den Inhalt liest. Better Auths
// Catch-all prüft Herkunft selbst und ist ausgenommen.
export const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const WRITE_GUARDS = new Set(['readUpload', 'readUploadToFile']);
// Abmeldelink des Monatsberichts (Spec Monatsbericht §2.1): ohne Sitzung, prüft Herkunft, Typ und 1 KiB selbst und darf nur diese Importe haben
// (`EXEMPT_IMPORTS`): aus dem Kern nur `unsubscribeMonthlyReport`, das nur den Schalter des Token-Kontos ändert.
export const MONTHLY_REPORT_UNSUBSCRIBE = 'src/app/api/monthly-report/unsubscribe/route.ts';
export const GUARD_EXEMPT = new Set(['src/app/api/auth/[...all]/route.ts', MONTHLY_REPORT_UNSUBSCRIBE]);
export const EXEMPT_IMPORTS: Record<string, Record<string, string[]>> = {
  [MONTHLY_REPORT_UNSUBSCRIBE]: {
    '@/core/pricing/monthly-report': ['unsubscribeMonthlyReport'], '@/core/runtime': ['getRuntime'], '@/i18n/routing': ['routing'],
    '@/app/_lib/upload': ['failureResponse', 'readLimited', 'reject', 'UPLOAD_IDLE_MS'],
  },
};
/** Importe einer Datei als Modul → Namen; Standard- und Namensraum-Importe als `default` bzw. `*`. */
export function importsOf(code: string, file = 'route.ts'): Record<string, string[]> {
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const result: Record<string, string[]> = {};
  for (const stmt of src.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const names = result[stmt.moduleSpecifier.text] ??= [];
    const clause = stmt.importClause;
    if (clause?.name) names.push('default');
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.push('*');
    if (bindings && ts.isNamedImports(bindings)) names.push(...bindings.elements.map(e => (e.propertyName ?? e.name).text));
  }
  return result;
}

const BODY_READS = new Set(['json', 'formData', 'text', 'arrayBuffer', 'blob', 'body', 'bytes']);
const isGuard = (node: ts.Node): node is ts.CallExpression => ts.isCallExpression(node) && ts.isIdentifier(node.expression) && WRITE_GUARDS.has(node.expression.text);
/** Knoten im selben Funktionsrumpf (ohne verschachtelte Funktionen), die `pred` erfüllen. */
function some(node: ts.Node, pred: (n: ts.Node) => boolean): boolean {
  if (pred(node)) return true;
  return ts.forEachChild(node, child => (ts.isFunctionLike(child) ? undefined : some(child, pred) || undefined)) ?? false;
}
/**
 * Codeprüfung 02.11.2026: Ein Schutzaufruf zählt nur `await`et und vor jeder Verarbeitung. Auf dem Weg vom Handler-Rumpf bis zum
 * Aufruf darf davor in keinem Block ein `return`/`throw` stehen (sonst unerreichbar oder umgangen) und kein Lesen des Körpers
 * (`req.json()`, `req.body`, …) des ersten Parameters.
 */
function guardedFirst(handler: ts.Node, request: string | undefined): boolean {
  const guards: ts.CallExpression[] = [];
  const find = (node: ts.Node) => { if (isGuard(node)) guards.push(node); ts.forEachChild(node, find); };
  find(handler);
  const readsBody = (n: ts.Node) => ts.isPropertyAccessExpression(n) && BODY_READS.has(n.name.text) && ts.isIdentifier(n.expression) && n.expression.text === request;
  const exits = (n: ts.Node) => ts.isReturnStatement(n) || ts.isThrowStatement(n);
  return guards.some(guard => {
    let parent = guard.parent; while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
    if (!ts.isAwaitExpression(parent)) return false;
    for (let node: ts.Node = guard; node !== handler && node.parent; node = node.parent) {
      const block = node.parent;
      if (!ts.isBlock(block) && !ts.isSourceFile(block)) continue;
      const before = block.statements.slice(0, block.statements.indexOf(node as ts.Statement));
      if (before.some(stmt => some(stmt, exits) || some(stmt, readsBody))) return false;
    }
    return true;
  });
}
export const exported = (node: ts.Node) => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some(m => m.kind === ts.SyntaxKind.ExportKeyword);

export function checkWriteGuards(code: string, file = 'route.ts'): string[] {
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const errors: string[] = [];
  const check = (method: string, fn: ts.Node | undefined) => {
    const body = fn && ts.isFunctionLike(fn) ? (fn as ts.FunctionLikeDeclaration).body : fn;
    const first = fn && ts.isFunctionLike(fn) ? (fn as ts.FunctionLikeDeclaration).parameters[0]?.name : undefined;
    if (!body || !guardedFirst(body, first && ts.isIdentifier(first) ? first.text : undefined)) errors.push(`${method} ohne ${[...WRITE_GUARDS].join('/')}`);
  };
  for (const stmt of src.statements) {
    if (ts.isFunctionDeclaration(stmt) && exported(stmt) && stmt.name && WRITE_METHODS.has(stmt.name.text)) check(stmt.name.text, stmt);
    if (ts.isVariableStatement(stmt) && exported(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) { if (WRITE_METHODS.has(decl.name.text)) check(decl.name.text, decl.initializer); continue; }
        for (const el of decl.name.elements) {
          const name = ts.isBindingElement(el) && ts.isIdentifier(el.name) ? el.name.text : '';
          if (WRITE_METHODS.has(name)) errors.push(`${name} nicht prüfbar (Destrukturierung)`);
        }
      }
    }
    if (ts.isExportDeclaration(stmt)) {
      if (!stmt.exportClause) errors.push('export * nicht prüfbar');
      else if (ts.isNamedExports(stmt.exportClause)) for (const el of stmt.exportClause.elements) if (WRITE_METHODS.has(el.name.text)) errors.push(`${el.name.text} nicht prüfbar (Re-Export)`);
    }
  }
  return errors;
}
