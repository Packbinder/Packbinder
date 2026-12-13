export const normalizeName=(name:string)=>name.normalize('NFKC').replaceAll('""','"').replace(/[‐‑‒–—−]/g,'-').toLowerCase().replace(/\s+/g,' ').trim();
