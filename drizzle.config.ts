import { globSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'sqlite',
  schema: globSync('./src/core/db/schema/*.ts').filter(path => !path.endsWith('.test.ts')),
  out: './drizzle',
});
