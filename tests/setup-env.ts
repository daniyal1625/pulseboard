import "dotenv/config";
import { afterAll } from "vitest";

process.env.SESSION_SECRET ??= "test-session-secret-0123456789abcdef0123456789abcdef";
process.env.RETENTION_DAYS ??= "30";
process.env.APP_URL = "";

afterAll(async () => {
  const { closeDb } = await import("@/lib/db");
  await closeDb();
});
