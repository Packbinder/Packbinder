import type { APIRoute } from 'astro';
import { routes } from '../routes';
import { getCollection } from 'astro:content';
import { contentPath } from '../wissen';
export const GET: APIRoute = async () => {
 const entries=await getCollection('wissen');
 const pairs=entries.filter(e=>e.data.lang==='de').map(e=>{
  const other=entries.find(o=>o.data.lang==='en'&&o.data.kind===e.data.kind&&o.data.key===e.data.key);
  if(!other)throw new Error('Missing translation: '+e.id);
  return {de:contentPath(e.data),en:contentPath(other.data)};
 });
 return new Response(
 '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' +
 [...Object.values(routes),...pairs].flatMap(pair => Object.entries(pair).map(([,path]) => '<url><loc>https://packbinder.com'+path+'</loc>'+
 Object.entries(pair).map(([lang,alt])=>`<xhtml:link rel="alternate" hreflang="${lang}" href="https://packbinder.com${alt}"/>`).join('')+
 `<xhtml:link rel="alternate" hreflang="x-default" href="https://packbinder.com${pair.en}"/>`+
 '</url>')).join('')+'</urlset>', {headers:{'Content-Type':'application/xml'}});
};
