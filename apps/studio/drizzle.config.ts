import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'turso',
  schema: './src/server/db/schema.ts',
  dbCredentials: {
    url: process.env.TURSO_DATABASE_URL ?? 'file:.data/dev.db',
    authToken: process.env.TURSO_AUTH_TOKEN
  }
});
