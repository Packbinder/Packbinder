import ts from 'typescript';

// Gate entry-status (Plan Öffnen O1): Jede Abfrage auf `collection_entry` nennt den Status oder steht auf einer ausdrücklichen
// Ausnahmeliste. Gezählt wird je oberster Deklaration (Funktion, Konstante): der Drizzle-Bezeichner `collectionEntry` außerhalb von
// Typen und SQL-Text, der `collection_entry` liest oder schreibt. „Nennt den Status“: `collectionEntry.status` oder `e.status`/`collection_entry.status` im SQL-Text.
export type EntryAccess = { name: string; status: boolean };

const SQL = /\b(from|join|update|into)\s+["`]?collection_entry\b/i;
const text = (node: ts.Node): string | null =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : null;

function declarationName(statement: ts.Statement): string {
  if (ts.isFunctionDeclaration(statement) && statement.name) return statement.name.text;
  if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.map(d => d.name.getText()).join(',');
  return '<top>';
}

export function entryAccesses(code: string): EntryAccess[] {
  const source = ts.createSourceFile('file.ts', code, ts.ScriptTarget.Latest, true);
  const out: EntryAccess[] = [];
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) continue;
    let touches = false; let status = false; let sqlText = '';
    const visit = (node: ts.Node, inType: boolean) => {
      const typeNode = inType || ts.isTypeNode(node);
      if (!typeNode && ts.isIdentifier(node) && node.text === 'collectionEntry') touches = true;
      if (!typeNode && ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'collectionEntry' && node.name.text === 'status') status = true;
      const value = text(node); if (value !== null) sqlText += ` ${value}`;
      ts.forEachChild(node, child => visit(child, typeNode));
    };
    visit(statement, false);
    if (SQL.test(sqlText)) touches = true;
    // SQL-Text mit Alias `e` oder vollem Tabellennamen: `… FROM ${collectionEntry} e WHERE e.status = 'active'`.
    if (/\b(e|collection_entry)\.["`]?status\b/.test(sqlText)) status = true;
    if (touches) out.push({ name: declarationName(statement), status });
  }
  return out;
}
