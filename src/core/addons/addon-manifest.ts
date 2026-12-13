import { z } from 'zod';

const label = z.object({ de: z.string().min(1), en: z.string().min(1) }).strict();
const identifier = z.string().regex(/^[a-z][a-z0-9_]*$/);
export const addonManifestSchema = z.object({
  id: identifier, name: label, description: label,
  version: z.string().regex(/^\d+\.\d+\.\d+$/), coreVersion: z.literal('0.1.0'),
  permissions: z.array(z.enum(['entries', 'folders', 'catalog', 'pricePoints', 'values', 'snapshots'])),
  tables: z.array(z.object({ name: identifier, userColumn: identifier }).strict()),
  settings: z.custom<z.ZodType<Record<string, unknown>>>(v => v instanceof z.ZodType),
  jobs: z.array(z.object({ id: identifier, scope: z.enum(['user', 'instance']), cron: z.string().min(1) }).strict()),
  pages: z.array(z.object({ path: z.string().regex(/^\/[a-z0-9/_-]+$/), name: label }).strict()),
  hosts: z.array(z.string().regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/)),
}).strict().superRefine((m, ctx) => {
  if (m.tables.some(t => !t.name.startsWith(`addon_${m.id}_`) || t.userColumn === 'id') || new Set(m.tables.map(t => t.name)).size !== m.tables.length || new Set(m.jobs.map(j => j.id)).size !== m.jobs.length)
    ctx.addIssue({ code: 'custom', message: 'Ungültige oder doppelte Addon-Tabelle/Job' });
});
export type AddonManifest = z.infer<typeof addonManifestSchema>;
