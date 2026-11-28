import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// drizzle-kit does not read `.env` on its own (unlike the Nitro app runtime).
config({ quiet: true });

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
  schemaFilter: ['public'],
  verbose: true,
})
