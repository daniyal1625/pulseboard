import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgres://pulseboard:pulseboard@localhost:5433/pulseboard",
  },
  strict: true,
  verbose: true,
});
