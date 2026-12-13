import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { userTables } from '../../src/core/userdata/registry';

// Regeln der Nutzertrennung (AGENTS.md), geprüft über den TypeScript-Compiler:
// (a) Code, der Nutzertabellen liest oder schreibt (Drizzle-Tabellen aus src/core/db/schema/), liegt unter
//     src/core/**/repo/ (Ausnahmen: src/core/auth/, src/core/userdata/, die Schema-Dateien selbst);
//     exportierte Funktionen unter repo/ nehmen ctx: UserContext als ersten Parameter.
// (b) Direktes SQL ($client, .prepare(, sql`…`) in Nicht-Test-Dateien nur in erlaubten Ordnern.
// (c) Jede repo/-Datei hat eine Datei *.isolation.test.ts, die expectIsolation aus tests/helpers/isolation
//     mit jeder exportierten Funktion des Repos aufruft.

const SQL_ALLOWED = [/^src\/core\/db\//, /^src\/core\/auth\//, /^src\/core\/userdata\//, /^src\/core\/(.+\/)?repo\//];
const SQL_ALLOWED_FILES = ['src/app/api/health/route.ts']; // SELECT 1 als Instanzabfrage
const REPO = /^src\/core\/(.+\/)?repo\/[^/]+\.ts$/;
const INSTANCE = /^src\/core\/userdata\/instance\/.+\.ts$/;
const TABLES_ALLOWED = [/^src\/core\/auth\//, /^src\/core\/userdata\//, /^src\/core\/db\/schema\//, /^src\/core\/(.+\/)?repo\//];
const SCHEMA_FILE = /\/src\/core\/db\/schema\/[^/]+\.ts$/;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
}

// Wurzel des geprüften Baums für den Pfad-Alias `@/` → `<root>/src/` (tsconfig `paths`; Codeprüfung 02.11.2026: übersehen).
let aliasRoot = '';
function resolveImport(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.') && !specifier.startsWith('@/')) return null;
  const base = specifier.startsWith('@/') ? join(aliasRoot, 'src', specifier.slice(2)) : resolve(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

// Exportname → Tabellenname für die Nutzertabellen einer Schema-Datei (export const x = sqliteTable('name', …)).
const schemaCache = new Map<string, Map<string, string>>();
function userTablesIn(schemaPath: string): Map<string, string> {
  const cached = schemaCache.get(schemaPath);
  if (cached) return cached;
  const names = new Set(userTables().map(entry => entry.table));
  const found = new Map<string, string>();
  for (const statement of parse(schemaPath).statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      const init = decl.initializer;
      if (!ts.isIdentifier(decl.name) || !init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression)) continue;
      const [first] = init.arguments;
      if (init.expression.text === 'sqliteTable' && first && ts.isStringLiteral(first) && names.has(first.text)) found.set(decl.name.text, first.text);
    }
  }
  schemaCache.set(schemaPath, found);
  return found;
}

function importedUserTables(path: string, source: ts.SourceFile): string[] {
  const tables = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const target = resolveImport(path, statement.moduleSpecifier.text);
    if (!target || !SCHEMA_FILE.test(target.split(sep).join('/'))) continue;
    const inModule = userTablesIn(target);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) for (const table of inModule.values()) tables.add(table);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const table = !element.isTypeOnly && inModule.get((element.propertyName ?? element.name).text);
        if (table) tables.add(table);
      }
    }
  }
  return [...tables].sort();
}

// Welche exportierten Repo-Funktionen ruft der Isolationstest in expectIsolation(…) tatsächlich auf? null: gar nicht.
function functionsUnderIsolation(testPath: string, repoPath: string): Set<string> | null {
  const source = parse(testPath);
  let helper: string | null = null;
  const repoNames = new Map<string, string>(); // lokaler Name → exportierter Name
  const repoNamespaces = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.importClause) continue;
    const bindings = statement.importClause.namedBindings;
    const specifier = statement.moduleSpecifier.text;
    if (/(^|\/)helpers\/isolation(\.ts)?$/.test(specifier) && bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if ((element.propertyName ?? element.name).text === 'expectIsolation') helper = element.name.text;
    }
    if (resolveImport(testPath, specifier) === repoPath && bindings) {
      if (ts.isNamespaceImport(bindings)) repoNamespaces.add(bindings.name.text);
      else for (const element of bindings.elements) repoNames.set(element.name.text, (element.propertyName ?? element.name).text);
    }
  }
  if (!helper) return null;
  const used = new Set<string>();
  let called = false;
  const collect = (node: ts.Node) => {
    if (ts.isIdentifier(node) && repoNames.has(node.text)) used.add(repoNames.get(node.text)!);
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && repoNamespaces.has(node.expression.text)) used.add(node.name.text);
    ts.forEachChild(node, collect);
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === helper) {
      called = true;
      for (const arg of node.arguments) collect(arg);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return called && used.size > 0 ? used : null;
}

const isTest = (path: string) => /\.test\.tsx?$/.test(path);

function directSql(source: ts.SourceFile): string[] {
  const found = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === '$client') found.add('$client');
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'prepare') found.add('.prepare');
    if (ts.isTaggedTemplateExpression(node) && (ts.isIdentifier(node.tag) ? node.tag.text : node.tag.getText(source)).split('.').pop() === 'sql') found.add('sql`…`');
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found];
}

type FunctionLike = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

function exportedFunctions(source: ts.SourceFile): { name: string; fn: FunctionLike }[] {
  const local = new Map<string, FunctionLike>();
  const exported = new Set<string>();
  const isExported = (node: ts.Node) => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some(m => m.kind === ts.SyntaxKind.ExportKeyword);
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      local.set(statement.name.text, statement);
      if (isExported(statement)) exported.add(statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) local.set(decl.name.text, decl.initializer);
        if (isExported(statement)) exported.add(decl.name.text);
      }
    } else if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) exported.add((element.propertyName ?? element.name).text);
    }
  }
  return [...exported].flatMap(name => {
    const fn = local.get(name);
    return fn ? [{ name, fn }] : [];
  });
}

function takesCtx(fn: FunctionLike, source: ts.SourceFile): boolean {
  const first = fn.parameters[0];
  return !!first && ts.isIdentifier(first.name) && first.name.text === 'ctx' && first.type?.getText(source) === 'UserContext';
}

// Follow exported capabilities through arbitrarily many barrels, including import + export.
function exportsInstance(root: string, path: string, seen = new Set<string>()): boolean {
  if (INSTANCE.test(relative(root, path).split(sep).join('/')) || /\/src\/core\/catalog\/promote\.ts$/.test(path)) return true;
  if (seen.has(path)) return false; seen.add(path);
  const source = parse(path);
  const imported = new Map<string, string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const target = resolveImport(path, statement.moduleSpecifier.text); const bindings = statement.importClause?.namedBindings;
    if (target && statement.importClause?.name) imported.set(statement.importClause.name.text, target);
    if (target && bindings) {
      if (ts.isNamespaceImport(bindings)) imported.set(bindings.name.text, target);
      else for (const element of bindings.elements) imported.set(element.name.text, target);
    }
  }
  for (const statement of source.statements) {
    if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
      const target = imported.get(statement.expression.text); if (target && exportsInstance(root, target, seen)) return true;
    }
    if (ts.isVariableStatement(statement) && statement.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const decl of statement.declarationList.declarations) if (decl.initializer && ts.isIdentifier(decl.initializer)) {
        const target = imported.get(decl.initializer.text); if (target && exportsInstance(root, target, seen)) return true;
      }
    }
    if (!ts.isExportDeclaration(statement)) continue;
    if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
      const target = resolveImport(path, statement.moduleSpecifier.text);
      if (target && exportsInstance(root, target, seen)) return true;
    } else if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const e of statement.exportClause.elements) { const target = imported.get((e.propertyName ?? e.name).text); if (target && exportsInstance(root, target, seen)) return true; }
    }
  }
  return false;
}

// Liefert Meldungen relativ zu root (das einen src/-Baum enthält).
export function checkUserScopeRules(root: string): string[] {
  aliasRoot = root;
  const problems: string[] = [];
  for (const path of [...walk(join(root, 'src')), ...walk(join(root, 'modules'))]) {
    const rel = relative(root, path).split(sep).join('/');
    const source = parse(path);
    if (!isTest(rel)) {
      for (const statement of source.statements) {
        const specifier = ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) ? statement.moduleSpecifier : undefined;
        if (!specifier || !ts.isStringLiteral(specifier)) continue;
        const target = resolveImport(path, specifier.text);
        if (target && exportsInstance(root, target) && (!rel.startsWith('src/core/') || rel.startsWith('src/core/addons/'))) {
          problems.push(`${rel}: Instanz-Schicht nur aus dem Kern ohne Addons importierbar`);
        }
      }
      const dynamicImport = (node: ts.Node) => {
        if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
          const specifier = node.arguments[0];
          const target = specifier && ts.isStringLiteral(specifier) ? resolveImport(path, specifier.text) : null;
          if (target && exportsInstance(root, target) && (!rel.startsWith('src/core/') || rel.startsWith('src/core/addons/'))) {
            const message = `${rel}: Instanz-Schicht nur aus dem Kern ohne Addons importierbar`; if (!problems.includes(message)) problems.push(message);
          }
        }
        ts.forEachChild(node, dynamicImport);
      };
      dynamicImport(source);
    }
    if (!rel.startsWith('src/')) continue;
    if (INSTANCE.test(rel) && !isTest(rel)) {
      for (const { name, fn } of exportedFunctions(source)) {
        const first = fn.parameters[0];
        if (!first || !ts.isIdentifier(first.name) || first.name.text !== 'tx' || first.type?.getText(source) !== 'Db' || fn.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword)) {
          problems.push(`${rel}: ${name} braucht synchrones tx: Db als ersten Parameter`);
        }
      }
    }
    if (!isTest(rel) && !SQL_ALLOWED.some(rule => rule.test(rel)) && !SQL_ALLOWED_FILES.includes(rel)) {
      for (const kind of directSql(source)) problems.push(`${rel}: direktes SQL (${kind}) außerhalb erlaubter Ordner`);
    }
    if (!isTest(rel) && !TABLES_ALLOWED.some(rule => rule.test(rel))) {
      const tables = importedUserTables(path, source);
      if (tables.length > 0) problems.push(`${rel}: Nutzertabellen (${tables.join(', ')}) außerhalb von repo/ importiert`);
    }
    if (REPO.test(rel) && !isTest(rel)) {
      const exported = exportedFunctions(source);
      for (const { name, fn } of exported) {
        if (!takesCtx(fn, source)) problems.push(`${rel}: ${name} braucht ctx: UserContext als ersten Parameter`);
      }
      const isolationName = basename(path).replace(/\.ts$/, '.isolation.test.ts');
      const isolation = join(dirname(path), isolationName);
      const covered = existsSync(isolation) ? functionsUnderIsolation(isolation, path) : undefined;
      if (covered === undefined) problems.push(`${rel}: Isolationstest ${isolationName} fehlt`);
      else if (covered === null) problems.push(`${rel}: ${isolationName} ruft expectIsolation nicht mit dem Repo auf`);
      else for (const { name } of exported) if (!covered.has(name)) problems.push(`${rel}: ${isolationName} prüft ${name} nicht mit expectIsolation`);
    }
  }
  return problems;
}
