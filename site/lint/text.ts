import { words } from './words.ts';
export type Exception = {file:string;word:string;reason:string};
export type PageText = {file:string;lang:string;title:string;description:string;body:string};
export function lint(page: PageText, allow: Exception[] = []) {
 const errors:string[] = [], warnings:string[] = [];
 if (page.title.length > 60) errors.push('title > 60');
 if (page.description.length > 155) errors.push('description > 155');
 const text = [page.title,page.description,page.body].join('. ');
 if (text.replaceAll('Yu-Gi-Oh!','Yu-Gi-Oh').replaceAll('Cardfight!! Vanguard','Cardfight Vanguard').includes('!')) errors.push('exclamation');
 for (const word of words[page.lang] ?? []) {
  const pattern = RegExp.escape(word);
  if (new RegExp('(?<![\\p{L}\\p{N}])'+pattern+'(?![\\p{L}\\p{N}])','iu').test(text) &&
      !allow.some(a => a.file === page.file && a.word.toLowerCase() === word.toLowerCase() && a.reason.trim())) errors.push(word);
 }
 for (const sentence of text.split(/[.!?]+|\n\s*\n/)) {
  const n = sentence.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  if(n>40) errors.push('sentence > 40'); else if(n>30) warnings.push('sentence > 30');
 }
 return { errors, warnings };
}
export function paired(files:string[]) {
 return files.filter(f => !files.includes(f.startsWith('de/') ? f.replace(/^de\//,'en/') : f.replace(/^en\//,'de/')));
}
