import { z } from 'astro/zod';
export const gameIds = ['pokemon','magic','yugioh','one-piece','riftbound','lorcana','cyberpunk','digimon','vanguard'] as const;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s,'Invalid date');
export const wissenSchema = z.object({
 title:z.string().trim().min(1).max(60),description:z.string().trim().min(1).max(155),
 lang:z.enum(['de','en']),kind:z.enum(['article','game']),key:z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),slug:z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
 stand:date,pruefenBis:date,spiele:z.array(z.enum(gameIds)).min(1),
 quellen:z.array(z.object({title:z.string().min(1),url:z.url().startsWith('https://'),primaer:z.boolean()})).min(1).refine(q=>q.some(s=>s.primaer),'Primary source required'),
}).refine(d=>{
 const next=new Date(d.stand); if(Number.isNaN(next.getTime())) return false;
 next.setUTCFullYear(next.getUTCFullYear()+1);
 return next.toISOString().slice(0,10)===d.pruefenBis;
},'Review date must be twelve months after stand').refine(d=>d.kind!=='game'||(d.spiele.length===1&&d.spiele[0]===d.slug),'Game entry must match its slug');
export function contentPath(data: {lang:string;kind:string;slug:string}) {
 return data.kind==='game'?`/${data.lang}/${data.slug}/`:`/${data.lang}/${data.lang==='de'?'wissen':'guides'}/${data.slug}/`;
}
