import ts from 'typescript';
import {posix} from 'node:path';
const allowed=new Set(['modules/games/yugioh/mapping/cardtrader.ts','modules/games/riftbound/mapping/cardtrader.ts','scripts/map-yugioh.ts','scripts/map-riftbound.ts']);
export function cardTraderViolations(file:string,code:string){
 if(allowed.has(file))return [];
 const errors:string[]=[];const tree=ts.createSourceFile(file,code,ts.ScriptTarget.Latest,true);
 function visit(node:ts.Node){
 if(ts.isImportDeclaration(node)&&node.importClause?.isTypeOnly)return;
 if(ts.isStringLiteralLike(node)){
 const value=node.text;
 const target=value.startsWith('.')?posix.normalize(posix.join(posix.dirname(file),value)):value.replace(/^@\//,'src/');
 if(/api\.cardtrader\.com/i.test(value)||/^modules\/games\/(yugioh|riftbound)\/mapping\/cardtrader(?:\.[cm]?[jt]s)?$/.test(target))
 errors.push(file+':'+tree.getLineAndCharacterOfPosition(node.getStart()).line);
 }
 ts.forEachChild(node,visit);
 }
 visit(tree);return errors;
}
