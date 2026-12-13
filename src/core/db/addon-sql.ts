type Token = { raw: string; value: string; kind: 'word' | 'identifier' | 'string' | 'symbol' };
type DdlStatement = { sql: string; dropIndex?: string };
function reject(): never { throw new Error('Addon-Migration: nur DDL auf eigene Tabellen und Indizes erlaubt'); }

// Deliberately small SQLite DDL subset. Split lexically, never on semicolons in strings/comments.
// SQLite validates column definitions/expressions afterwards, one prepared statement at a time.
function tokenize(sql: string): Token[][] {
  if (sql.includes('\0')) reject();
  const lex = /\s+|--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|[a-zA-Z_][a-zA-Z_0-9]*|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|<=|>=|<>|!=|==|\|\||->>|->|[(),.;+*/%=<>!|&~-]/y;
  const statements: Token[][] = []; let current: Token[] = []; let offset = 0;
  while (offset < sql.length) {
    lex.lastIndex = offset; const match = lex.exec(sql); if (!match) reject();
    const raw = match[0]; offset = lex.lastIndex;
    if (/^\s/.test(raw) || raw.startsWith('--') || raw.startsWith('/*')) continue;
    if (raw === ';') { if (current.length) statements.push(current); current = []; continue; }
    const quoted = ['"', '`', '['].includes(raw[0]);
    current.push({ raw, value: quoted ? raw.slice(1, -1).replaceAll(raw[0].repeat(2), raw[0]) : raw,
      kind: quoted ? 'identifier' : raw[0] === "'" ? 'string' : /^[a-zA-Z_]/.test(raw) ? 'word' : 'symbol' });
  }
  if (current.length) statements.push(current);
  return statements;
}

export function addonDdl(sql: string, addonId: string, tables: ReadonlySet<string>): DdlStatement[] {
  const prefix = `addon_${addonId}_`;
  return tokenize(sql).map(tokens => {
    let pos = 0;
    const is = (index: number, word: string) => tokens[index]?.kind === 'word' && tokens[index].value.toUpperCase() === word;
    const take = (word: string) => { if (!is(pos, word)) return false; pos++; return true; };
    const need = (word: string) => { if (!take(word)) reject(); };
    const identifier = () => { const token = tokens[pos++]; if (!token || !['word', 'identifier'].includes(token.kind) || !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(token.value)) reject(); return token.value; };
    const own = (table: boolean) => { const name = identifier(); if (!name.startsWith(prefix) || table && !tables.has(name)) reject(); return name; };
    const end = () => { if (pos !== tokens.length) reject(); };
    const ifNotExists = () => { if (take('IF')) { need('NOT'); need('EXISTS'); } };
    const ifExists = () => { if (take('IF')) need('EXISTS'); };
    const balanced = (start: number, stopAtClose = false) => {
      let depth = 0;
      for (let i = start; i < tokens.length; i++) {
        if (tokens[i].kind !== 'symbol') continue;
        if (tokens[i].raw === '(') depth++;
        if (tokens[i].raw === ')') { if (--depth < 0) reject(); if (stopAtClose && depth === 0) return i + 1; }
      }
      if (depth || stopAtClose) reject(); return tokens.length;
    };
    // DML/query/control words cannot occur inside this DDL subset either. FK ON UPDATE/DELETE
    // actions are declarative constraints, and remain valid (including references to core tables).
    for (let i = 0; i < tokens.length; i++) if (tokens[i].kind === 'word') {
      const word = tokens[i].value.toUpperCase();
      if (['SELECT', 'INSERT', 'ATTACH', 'DETACH', 'PRAGMA', 'BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'SAVEPOINT', 'RELEASE', 'VACUUM', 'ANALYZE', 'REINDEX', 'TRIGGER', 'VIEW', 'VIRTUAL', 'TEMP', 'TEMPORARY'].includes(word)) reject();
      if (['UPDATE', 'DELETE'].includes(word) && !is(i - 1, 'ON')) reject();
    }
    let dropIndex: string | undefined;
    if (take('CREATE')) {
      const unique = take('UNIQUE');
      if (!unique && take('TABLE')) {
        ifNotExists(); own(true);
        if (tokens[pos]?.raw !== '(') reject(); pos = balanced(pos, true);
        const suffix = tokens.slice(pos).map(t => t.value.toUpperCase()).join(' ');
        if (!['', 'STRICT', 'WITHOUT ROWID', 'STRICT , WITHOUT ROWID', 'WITHOUT ROWID , STRICT'].includes(suffix)) reject();
        pos = tokens.length;
      } else {
        need('INDEX'); ifNotExists(); own(false); need('ON'); own(true);
        if (tokens[pos]?.raw !== '(') reject(); pos = balanced(pos, true);
        if (take('WHERE')) { if (pos === tokens.length) reject(); pos = balanced(pos); }
      }
    } else if (take('ALTER')) {
      need('TABLE'); own(true);
      if (take('ADD')) { take('COLUMN'); identifier(); if (pos === tokens.length) reject(); pos = balanced(pos); }
      else if (take('RENAME')) {
        if (take('TO')) own(true);
        else { take('COLUMN'); identifier(); need('TO'); identifier(); }
      } else if (take('DROP')) { take('COLUMN'); identifier(); }
      else reject();
    } else if (take('DROP')) {
      if (take('TABLE')) { ifExists(); own(true); }
      else { need('INDEX'); ifExists(); dropIndex = own(false); }
    } else reject();
    end();
    return { sql: tokens.map(t => t.raw).join(' '), ...(dropIndex ? { dropIndex } : {}) };
  });
}
