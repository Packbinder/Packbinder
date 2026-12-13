import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

function files(root: string, dir: string, problems: string[]): string[] {
  const stat = lstatSync(dir, { throwIfNoEntry: false }); if (!stat) return [];
  if (stat.isSymbolicLink()) { problems.push(`${relative(root, dir)}: Symlink im Addon-Ordner verboten`); return []; }
  if (!stat.isDirectory()) return /\.[cm]?[jt]sx?$/.test(dir) ? [dir] : [];
  return readdirSync(dir).flatMap(name => files(root, join(dir, name), problems));
}
// Addons are reviewed repository code, not a JS sandbox. Reject ambient capabilities and every
// import outside the addon, the single public API, and the explicit pure-library allowlist.
export function checkAddonSurface(root: string): string[] {
  const problems: string[] = [];
  const bases = [join(root, 'modules/addons'), join(root, 'tests/fixtures/addons')];
  const publicPath = join(root, 'src/core/addons/public');
  for (const base of bases) for (const path of files(root, base, problems)) {
    const rel = relative(root, path); const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const ownRoot = join(base, relative(base, path).split('/')[0]);
    const report = (message: string) => { const full = `${rel}: ${message}`; if (!problems.includes(full)) problems.push(full); };
    const checkImport = (specifier: ts.Expression | undefined, typesOnly = false) => {
      if (!specifier || !ts.isStringLiteral(specifier)) { report('Import muss statisch prüfbar sein'); return; }
      const value = specifier.text;
      if (value === 'zod') return;
      const target = value.startsWith('.') ? resolve(dirname(path), value).replace(/\.tsx?$/, '') : '';
      if (target === publicPath) { if (!typesOnly) report('Addon-API wird vom Kern übergeben; public erlaubt nur Typimporte'); return; }
      if (base === join(root, 'modules/addons') && path === join(base, 'index.ts') && /^\.\/[a-z][a-z0-9_-]*(?:\/index)?(?:\.ts)?$/.test(value)) return;
      if (target.startsWith(`${ownRoot}/`)) return;
      report(`Import außerhalb der Addon-Fläche: ${value}`);
    };
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && node.text === 'require' && !(ts.isCallExpression(node.parent) && node.parent.expression === node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) report('require-Alias ist nicht erlaubt');
      if (ts.isImportTypeNode(node)) checkImport(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined, true);
      if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) checkImport(node.moduleReference.expression);
      if (ts.isImportDeclaration(node)) {
        const clause = node.importClause; const bindings = clause?.namedBindings;
        checkImport(node.moduleSpecifier, clause?.isTypeOnly || !!clause && !clause.name && !!bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every(e => e.isTypeOnly));
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        const clause = node.exportClause;
        checkImport(node.moduleSpecifier, node.isTypeOnly || !!clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every(e => e.isTypeOnly));
      }
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === 'require')) checkImport(node.arguments[0]);
      if (ts.isIdentifier(node) && ['fetch', 'globalThis', 'global', 'window', 'self', 'process', 'module', 'getRuntime', 'createAddonApi', 'eval', 'Function', 'XMLHttpRequest', 'WebSocket'].includes(node.text)) {
        // api.fetch is permitted; a free fetch (including an alias) is not.
        if (!(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) report(`Verbotene globale Fähigkeit: ${node.text}`);
        if (['getRuntime', 'createAddonApi'].includes(node.text)) report(`${node.text} ist keine Addon-API`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return problems;
}
