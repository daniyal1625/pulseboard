import { sql } from "drizzle-orm";

import { DAY_MS, PRUNE_BATCH_SIZE } from "@/lib/constants";
import { getDb } from "@/lib/db";
import { events, type NewEventRow } from "@/lib/db/schema";
import type { ValidatedEvent } from "@/lib/ingest";

export function retentionCutoff(now: Date, retentionDays: number): Date {
  return new Date(now.getTime() - retentionDays * DAY_MS);
}

/**
 * Deletes at most `limit` expired events for one project so a large backlog is
 * drained in short, index-backed passes instead of one long table lock.
 */
export async function pruneOldEvents(
  projectId: string,
  cutoff: Date,
  limit: number = PRUNE_BATCH_SIZE,
): Promise<number> {
  const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), PRUNE_BATCH_SIZE));
  const db = getDb();
  const result = await db.execute(sql`
    WITH doomed AS (
      SELECT ${events.id}
      FROM ${events}
      WHERE ${events.projectId} = ${projectId}
        AND ${events.ts} < ${cutoff}
      ORDER BY ${events.ts} ASC
      LIMIT ${boundedLimit}
    )
    DELETE FROM ${events}
    USING doomed
    WHERE ${events.id} = doomed.id
  `);
  return Number(result.rowCount ?? 0);
}

export async function insertEvents(projectId: string, incoming: ValidatedEvent[]): Promise<number> {
  if (incoming.length === 0) return 0;
  const now = new Date();
  const rows: NewEventRow[] = incoming.map((event) => ({
    projectId,
    name: event.name,
    anonymousId: event.anonymousId,
    ts: event.ts,
    receivedAt: now,
    properties: event.properties,
  }));
  const db = getDb();
  await db.insert(events).values(rows);
  return rows.length;
}
