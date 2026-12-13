import ts from 'typescript';
import { readdir, readFile, writeFile } from 'node:fs/promises';
// Read literal module metadata without loading application code or its dependencies.
export async function buildNotices() {
 const notices=[];
 for(const dir of await readdir('../modules/sources')){
  let source;
  try{source=await readFile(`../modules/sources/${dir}/index.ts`,'utf8');}catch{continue;}
  const ast=ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true);
  const constants=new Map();
  function value(node){
   if(ts.isStringLiteral(node))return node.text;
   if(ts.isIdentifier(node)&&constants.has(node.text))return constants.get(node.text);
   if(ts.isObjectLiteralExpression(node))return Object.fromEntries(node.properties.filter(ts.isPropertyAssignment).map(p=>[p.name.getText(ast),value(p.initializer)]));
   throw new Error('Notice must use local string literals: '+dir);
  }
  function collect(node){
   if(ts.isVariableDeclaration(node)&&node.initializer&&ts.isStringLiteral(node.initializer))constants.set(node.name.getText(ast),node.initializer.text);
   ts.forEachChild(node,collect);
  }
  collect(ast);
  function visit(node){
   if(ts.isPropertyAssignment(node)&&node.name.getText(ast)==='notice')notices.push(value(node.initializer));
   ts.forEachChild(node,visit);
  }
  visit(ast);
 }
 await writeFile('src/notices.json',JSON.stringify(notices,null,2)+'\n');
}
