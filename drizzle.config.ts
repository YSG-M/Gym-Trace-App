import { defineConfig } from 'drizzle-kit';

// Generates SQL migrations only (`npm run db:generate`). Apply them with wrangler d1 migrations apply.
export default defineConfig({
  dialect: 'sqlite',
  schema: './backend/src/db/schema.ts',
  out: './backend/migrations',
});
