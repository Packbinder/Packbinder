import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';
import { wissenSchema } from './wissen';
export const collections = {
 wissen: defineCollection({loader:glob({pattern:'**/*.md',base:'./src/content/wissen',generateId:({entry})=>entry.replace(/\.md$/,'')}),schema:wissenSchema}),
 legal: defineCollection({
 loader:glob({pattern:'**/*.md',base:'./src/content/legal'}),
 schema:z.object({title:z.string().max(60),description:z.string().max(155),lang:z.enum(['de','en']),kind:z.enum(['imprint','privacy']),slug:z.string()}),
 }),
};
