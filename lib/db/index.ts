import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

import * as schema from "@/lib/db/schema";
import { getServerEnv } from "@/lib/env";

export type Database = NodePgDatabase<typeof schema>;

type DbGlobal = {
  __pulseboardPool?: pg.Pool;
  __pulseboardDb?: Database;
};

const globalForDb = globalThis as unknown as DbGlobal;

function createPool(): pg.Pool {
  const { databaseUrl } = getServerEnv();
  return new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

export function getPool(): pg.Pool {
  if (!globalForDb.__pulseboardPool) {
    globalForDb.__pulseboardPool = createPool();
  }
  return globalForDb.__pulseboardPool;
}

export function getDb(): Database {
  if (!globalForDb.__pulseboardDb) {
    globalForDb.__pulseboardDb = drizzle(getPool(), { schema });
  }
  return globalForDb.__pulseboardDb;
}

export async function closeDb(): Promise<void> {
  const pool = globalForDb.__pulseboardPool;
  globalForDb.__pulseboardPool = undefined;
  globalForDb.__pulseboardDb = undefined;
  if (pool) await pool.end();
}
