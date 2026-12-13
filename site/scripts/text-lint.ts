import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lint, paired } from '../lint/text.ts';
import { parseFrontmatter } from 'astro/markdown';
import { wissenSchema } from '../src/wissen.ts';
import { allow } from '../lint/allow.ts';
const flatten=(value:unknown):string=>typeof value==='string'?value:Array.isArray(value)?value.map(flatten).join('. '):value&&typeof value==='object'?Object.values(value).map(flatten).join('. '):'';
const files:string[]=[];
async function visit(dir:string){
 for(const entry of await readdir(dir,{withFileTypes:true})){
 const path=join(dir,entry.name);
 if(entry.isDirectory())await visit(path);
 else if(path.endsWith('.json') || path.endsWith('.md')){
 const raw=await readFile(path,'utf8');
 const knowledge=path.includes('/wissen/');
 const parsed=knowledge?parseFrontmatter(raw):undefined;
 if(parsed)wissenSchema.parse(parsed.frontmatter);
 const data=parsed?{...parsed.frontmatter,body:parsed.content}:path.endsWith('.json')?JSON.parse(raw):{
 title:raw.match(/^title: "(.*)"$/m)?.[1]??'',
 description:raw.match(/^description: "(.*)"$/m)?.[1]??'',
 body:raw.replace(/^---[\s\S]*?---/,''),
 };
 const relative=path.replace('src/content/','').replace(/\.json$/,'');
 const file=parsed ? parsed.frontmatter.lang+'/'+parsed.frontmatter.kind+'/'+parsed.frontmatter.key : ['de','en'].includes(relative)?relative+'/home':path.endsWith('.md') ? raw.match(/^lang: (.*)$/m)?.[1]+'/'+raw.match(/^kind: (.*)$/m)?.[1] : relative;
 files.push(file);
 const result=lint({file,lang:file.split('/')[0],title:data.title,description:data.description,body:flatten(Object.fromEntries(Object.entries(data).filter(([k])=>k!=='title'&&k!=='description'&&(!parsed||k==='body'))))},allow);
 for(const warning of result.warnings)console.warn(file+': '+warning);
 if(result.errors.length)throw new Error(file+': '+result.errors.join(', '));
 }
 }
}
await visit('src/content');
if(new Set(files).size!==files.length)throw new Error('Duplicate language/key pair');
if(paired(files).length)throw new Error('Missing translation: '+paired(files).join(', '));
console.log('Text lint passed: '+files.length+' files');
