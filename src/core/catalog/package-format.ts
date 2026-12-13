import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { verify } from 'node:crypto';
import { z } from 'zod';
import { catalogFieldSchema } from './fields';
import { sourceKeySchema } from './records';
const nonempty = z.string().min(1);
export const versionSchema = z.string().regex(/^\d{8}\.[1-9]\d*$/);
export const packageIdSchema = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
export const kindSchema = z.enum(['set', 'card', 'sealed']);
export const packageKeySchema = sourceKeySchema.extend({ status: z.enum(['active', 'former']) });
export const revocationSchema = z.strictObject({ keyspace: z.enum(['set', 'item']), source: nonempty, externalId: nonempty, wrongId: packageIdSchema });
export const directoryEntrySchema = z.strictObject({ id: packageIdSchema, game: nonempty, kind: kindSchema, status: z.enum(['active', 'withheld']) });
export const packageEntrySchema = z.strictObject({
  id: packageIdSchema, kind: kindSchema, setId: packageIdSchema.optional(), numberKey: nonempty.optional(),
  variants: z.array(nonempty).optional(), category: nonempty.optional(), keyOnly: z.boolean(),
  keys: z.array(packageKeySchema).min(1),
  priceKeys: z.array(z.strictObject({ variant: z.string(), source: nonempty, externalId: nonempty, field: nonempty })),
  fields: z.partialRecord(catalogFieldSchema.exclude(['keys']), z.strictObject({ value: z.union([nonempty, z.array(nonempty)]), origin: nonempty })),
});
export type PackageEntry = z.infer<typeof packageEntrySchema>;
export type Revocation = z.infer<typeof revocationSchema>;
export type DirectoryEntry = z.infer<typeof directoryEntrySchema>;
export const manifestSchema = z.strictObject({
  format: z.literal(1), version: versionSchema, createdAt: z.iso.datetime(), dataCommit: nonempty,
  games: z.record(z.string().regex(/^[a-z0-9-]+$/), z.strictObject({ file: z.string().regex(/^[a-z0-9-]+\.jsonl\.gz$/), sets: z.number().int().nonnegative(), items: z.number().int().nonnegative(), keyOnly: z.number().int().nonnegative() })),
  fields: z.record(nonempty, z.array(catalogFieldSchema)), contentHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type PackageManifest = z.infer<typeof manifestSchema>;
export const indexSchema = z.strictObject({ version: versionSchema, files: z.array(nonempty) });
export function compareVersion(a: string, b: string): number {
  const av = versionSchema.parse(a).split('.').map(BigInt); const bv = versionSchema.parse(b).split('.').map(BigInt);
  return av[0] < bv[0] ? -1 : av[0] > bv[0] ? 1 : av[1] < bv[1] ? -1 : av[1] > bv[1] ? 1 : 0;
}
export async function verifySignature(bytes: Buffer, signature: Buffer, keysDir: string): Promise<boolean> {
  const revoked = new Set((await readFile(join(keysDir, 'revoked.txt'), 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; })).split(/\s+/));
  for (const file of await readdir(keysDir)) {
    if (!file.endsWith('.pub') || revoked.has(file)) continue;
    try { if (verify(null, bytes, await readFile(join(keysDir, file)), signature)) return true; } catch { /* malformed trust anchor does not verify */ }
  }
  return false;
}
