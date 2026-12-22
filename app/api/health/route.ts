import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { jsonError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getDb().execute(sql`SELECT 1`);
    return jsonOk({ ok: true });
  } catch {
    return jsonError(503, "server_error", "Database unavailable.");
  }
}
