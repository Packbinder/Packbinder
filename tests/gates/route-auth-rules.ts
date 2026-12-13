import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { exported } from './write-routes-rules';

// TCG-32: Aufrufprüfung, keine Kontrollfluss- oder Besitzprüfung; auch nicht ausgewertete Ergebnisse zählen.
// GET /api/health ruft requireAdmin weich auf und liefert ohne Admin nur status/db: zählt, erzwingt aber keine Sitzung.
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
export const HELPERS = new Set([
  // src/core/auth/context.ts: requireUser verlangt eine gültige Sitzung; requireAdmin zusätzlich die Admin-Rolle.
  'requireUser', 'requireAdmin',
  // src/app/_lib/upload.ts: beide rufen checkUpload auf, das (rule.auth ?? requireUser) awaitet.
  // Vorhandene rule.auth-Aufrufer verwenden requireAdmin; neue Regeln müssen ebenfalls eine Sitzung verlangen.
  'readUpload', 'readUploadToFile',
  // src/app/_lib/upload.ts: beide awaiten requireUser vor dem Laden/Ausliefern.
  'download', 'imageResponse',
]);
// auth.api.getSession gibt es im Better-Auth-POST nur bedingt für den Passwortwechsel, ohne Ablehnung bei null.
// Es verlangt selbst keine Sitzung und zählt deshalb nicht als Auth-Helfer; beide Auth-Methoden bleiben einzeln ausgenommen.

/** Pfad relativ zu src/app, dann Methode (bei unbekanntem export *: *); jeder Eintrag braucht einen Grund. */
export const EXEMPT: Record<string, string> = {
  'api/auth/[...all] GET': 'öffentlich gewollt: Better Auth selbst, GET-Endpunkte nach Erlaubt-Liste',
  'api/auth/[...all] POST': 'öffentlich gewollt: Better Auth selbst, Anmeldung/Registrierung/Reset nach Erlaubt-Liste',
  'api/monthly-report/unsubscribe POST': 'Token-geschützt: Einmaltoken nur als Hash, ohne Sitzung gewollt (Spec Monatsbericht §2.1)',
};

type Finding =
  | { kind: 'handler'; method: string; guarded: boolean }
  | { kind: 'unknown'; method: string; reason: string };

type FunctionNode = ts.FunctionLikeDeclaration;

function isFunction(n: ts.Node | undefined): n is ts.ArrowFunction | ts.FunctionExpression {
  return !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));
}

/** Named Imports nur aus den echten Helferdateien; Alias und relative Pfade sind erlaubt.
 * Jede weitere Wert-Bindung gleichen Namens sperrt ihn konservativ in der ganzen Datei.
 */
function importedHelpers(source: ts.SourceFile, file: string): Map<string, string> {
  const helpers = new Map<string, string>();
  const bindings = new Map<string, number>();
  const bind = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) bindings.set(name.text, (bindings.get(name.text) ?? 0) + 1);
    else for (const element of name.elements) if (ts.isBindingElement(element)) bind(element.name);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)
      || ts.isClassDeclaration(node) || ts.isClassExpression(node) || ts.isEnumDeclaration(node) || ts.isImportEqualsDeclaration(node)
      || ts.isImportClause(node) || ts.isImportSpecifier(node) || ts.isNamespaceImport(node)) {
      if (node.name) bind(node.name);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier) || stmt.importClause?.isTypeOnly) continue;
    const specifier = stmt.moduleSpecifier.text;
    const target = specifier.startsWith('@/') ? resolve('src', specifier.slice(2))
      : specifier.startsWith('.') ? resolve(dirname(file), specifier) : '';
    const modulePath = target.replace(/\.ts$/, '');
    const names = stmt.importClause?.namedBindings;
    if (!names || !ts.isNamedImports(names)) continue;
    for (const entry of names.elements) {
      const name = (entry.propertyName ?? entry.name).text;
      const expected = name === 'requireUser' || name === 'requireAdmin' ? 'src/core/auth/context' : 'src/app/_lib/upload';
      if (!entry.isTypeOnly && HELPERS.has(name) && modulePath === resolve(expected) && bindings.get(entry.name.text) === 1) {
        helpers.set(entry.name.text, name);
      }
    }
  }
  return helpers;
}

function isHelper(call: ts.CallExpression, helpers: Map<string, string>): boolean {
  if (!ts.isIdentifier(call.expression)) return false;
  const name = helpers.get(call.expression.text);
  if (!name) return false;
  if (name !== 'readUpload' && name !== 'readUploadToFile') return true;
  // Inline-Regeln sind prüfbar. Referenzen, Spreads und berechnete Schlüssel könnten auth überschreiben: kein stiller Durchlauf.
  const rule = call.arguments[1];
  return !!rule && ts.isObjectLiteralExpression(rule) && rule.properties.every(prop => {
    if (ts.isSpreadAssignment(prop) || ts.isComputedPropertyName(prop.name)) return false;
    const property = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : '';
    if (property !== 'auth') return true;
    if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.initializer)) return false;
    const auth = helpers.get(prop.initializer.text);
    return auth === 'requireUser' || auth === 'requireAdmin';
  });
}

/** Top-Level-Funktionen der Datei: `function x` und `const x = (async) () => …`. */
function localFunctions(datei: ts.SourceFile): Map<string, FunctionNode> {
  const karte = new Map<string, FunctionNode>();
  for (const s of datei.statements) {
    if (ts.isFunctionDeclaration(s) && s.name && s.body) karte.set(s.name.text, s);
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && isFunction(d.initializer)) karte.set(d.name.text, d.initializer);
      }
    }
  }
  return karte;
}

/** Ruft `knoten` (transitiv über lokale Funktionen) einen Auth-Helfer auf? */
function callsHelper(
  knoten: ts.Node,
  lokal: Map<string, FunctionNode>,
  helpers: Map<string, string>,
  besucht = new Set<FunctionNode>(),
): boolean {
  let gefunden = false;
  const lauf = (n: ts.Node): void => {
    if (gefunden) return;
    if (ts.isCallExpression(n)) {
      const name = ts.isIdentifier(n.expression) ? n.expression.text : null;
      if (isHelper(n, helpers)) {
        gefunden = true;
        return;
      }
      const ziel = name !== null ? lokal.get(name) : undefined;
      if (ziel && !besucht.has(ziel)) {
        besucht.add(ziel);
        if (callsHelper(ziel, lokal, helpers, besucht)) {
          gefunden = true;
          return;
        }
      }
    }
    ts.forEachChild(n, lauf);
  };
  lauf(knoten);
  return gefunden;
}

/** Körper eines `export const X = …`: Funktion, Hülle mit Funktion oder lokaler `impl`. */
function handlerFromInitializer(
  init: ts.Expression | undefined,
  lokal: Map<string, FunctionNode>,
): FunctionNode | undefined {
  if (!init) return undefined;
  if (isFunction(init)) return init;
  if (ts.isIdentifier(init)) return lokal.get(init.text);
  if (ts.isCallExpression(init)) {
    const letztes = init.arguments.at(-1);
    if (isFunction(letztes)) return letztes;
    if (letztes && ts.isIdentifier(letztes)) return lokal.get(letztes.text);
  }
  return undefined;
}

/** Zerlegt eine Route-Datei in ihre exportierten HTTP-Handler. */
export function checkRouteAuth(quelltext: string, file = 'route.ts'): Finding[] {
  const datei = ts.createSourceFile('route.ts', quelltext, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const lokal = localFunctions(datei);
  const helpers = importedHelpers(datei, file);
  const befunde: Finding[] = [];

  for (const s of datei.statements) {
    if (ts.isFunctionDeclaration(s) && exported(s) && s.name && METHODS.has(s.name.text)) {
      befunde.push({ kind: 'handler', method: s.name.text, guarded: callsHelper(s, lokal, helpers) });
    } else if (ts.isVariableStatement(s) && exported(s)) {
      for (const d of s.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) {
          if (!METHODS.has(d.name.text)) continue;
          const fn = handlerFromInitializer(d.initializer, lokal);
          befunde.push(
            fn
              ? { kind: 'handler', method: d.name.text, guarded: callsHelper(fn, lokal, helpers) }
              : { kind: 'unknown', method: d.name.text, reason: 'Handler-Körper nicht in dieser Datei' },
          );
        } else {
          // Destrukturierung: `export const { GET, POST } = toNextJsHandler(auth)`
          const namen = d.name.elements.flatMap((el) =>
            ts.isBindingElement(el) ? [(el.propertyName ?? el.name).getText(datei), el.name.getText(datei)] : [],
          );
          for (const method of new Set(namen.filter(n => METHODS.has(n)))) {
            befunde.push({ kind: 'unknown', method, reason: 'Destrukturierung' });
          }
        }
      }
    } else if (ts.isExportDeclaration(s)) {
      // `export { x as GET }`, `export { GET } from '…'`, `export * from '…'`
      const namen =
        s.exportClause && ts.isNamedExports(s.exportClause)
          ? s.exportClause.elements.map((el) => el.name.text)
          : ['*'];
      for (const method of namen.filter(n => n === '*' || METHODS.has(n))) {
        befunde.push({ kind: 'unknown', method, reason: 'Re-Export' });
      }
    }
  }
  return befunde;
}
