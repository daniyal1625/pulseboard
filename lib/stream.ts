import { and, asc, eq, gt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import {
  EVENT_NAME_PATTERN,
  PROPERTY_KEY_PATTERN,
  STREAM_BATCH_LIMIT,
  STREAM_LATEST_LIMIT,
  STREAM_MAX_SLOTS_PER_PROJECT,
} from "@/lib/constants";
import { AnalyticsQueryError } from "@/lib/analytics-config";
import { getDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import type { StreamTickMessage } from "@/lib/types";

export type StreamFilters = {
  name: string | null;
  propKey: string | null;
  propValue: string | null;
};

export type StreamEventRow = {
  id: number;
  name: string;
  ts: Date | string;
};

const optionalText = (max: number) =>
  z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  }, z.string().max(max).optional());

const streamFilterSchema = z
  .object({
    name: optionalText(120).refine(
      (value) => value === undefined || EVENT_NAME_PATTERN.test(value),
      "name contains invalid characters",
    ),
    propKey: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().regex(PROPERTY_KEY_PATTERN).optional(),
    ),
    propValue: optionalText(240),
  })
  .superRefine((value, ctx) => {
    if ((value.propKey && !value.propValue) || (!value.propKey && value.propValue)) {
      ctx.addIssue({
        code: "custom",
        path: ["propKey"],
        message: "propKey and propValue must be provided together",
      });
    }
  });

export function parseStreamFilters(params: URLSearchParams): StreamFilters {
  const parsed = streamFilterSchema.safeParse({
    name: params.get("name") ?? undefined,
    propKey: params.get("propKey") ?? undefined,
    propValue: params.get("propValue") ?? undefined,
  });
  if (!parsed.success) {
    throw new AnalyticsQueryError(parsed.error.issues[0]?.message ?? "Invalid stream filters.");
  }
  return {
    name: parsed.data.name ?? null,
    propKey: parsed.data.propKey ?? null,
    propValue: parsed.data.propValue ?? null,
  };
}

/**
 * Reads new events for the stream. Only id, name and ts are selected — never
 * properties or anonymous ids — so SSE frames cannot leak raw event payloads.
 */
export async function fetchEventsAfter(
  projectId: string,
  cursor: number,
  filters: StreamFilters,
  limit: number = STREAM_BATCH_LIMIT,
): Promise<StreamEventRow[]> {
  const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), STREAM_BATCH_LIMIT));
  const conditions: SQL[] = [eq(events.projectId, projectId), gt(events.id, cursor)];
  if (filters.name) conditions.push(sql`${events.name} = ${filters.name}`);
  if (filters.propKey && filters.propValue !== null) {
    conditions.push(
      sql`jsonb_typeof(${events.properties} -> ${filters.propKey}) IN ('string', 'number', 'boolean')`,
    );
    conditions.push(sql`${events.properties} ->> ${filters.propKey} = ${filters.propValue}`);
  }

  const db = getDb();
  return db
    .select({ id: events.id, name: events.name, ts: events.ts })
    .from(events)
    .where(and(...conditions))
    .orderBy(asc(events.id))
    .limit(boundedLimit);
}

export async function getLatestEventId(projectId: string): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ maxId: sql<number>`coalesce(max(${events.id}), 0)`.mapWith(Number) })
    .from(events)
    .where(eq(events.projectId, projectId));
  return Number(rows[0]?.maxId ?? 0);
}

export function summarizeTick(rows: StreamEventRow[], atMs: number = Date.now()): StreamTickMessage {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.name, (counts.get(row.name) ?? 0) + 1);

  const sortedCounts = [...counts.entries()].sort((a, b) =>
    b[1] === a[1] ? a[0].localeCompare(b[0]) : b[1] - a[1],
  );

  const sortedRows = [...rows].sort((a, b) => a.id - b.id);
  const latest = sortedRows.slice(-STREAM_LATEST_LIMIT).map((row) => ({
    name: row.name,
    ts: new Date(row.ts).toISOString(),
  }));

  return {
    type: "tick",
    at: new Date(atMs).toISOString(),
    count: sortedRows.length,
    byName: Object.fromEntries(sortedCounts),
    latest,
  };
}

export function formatSseData(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export function formatSseRetry(retryMs: number): string {
  return `retry: ${Math.max(0, Math.trunc(retryMs))}\n\n`;
}

export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

const activeSlots = new Map<string, number>();

/** Bounds concurrent SSE connections per project so a tab leak cannot pile up DB polls. */
export function acquireStreamSlot(
  projectId: string,
  maxSlots: number = STREAM_MAX_SLOTS_PER_PROJECT,
): (() => void) | null {
  const current = activeSlots.get(projectId) ?? 0;
  if (current >= maxSlots) return null;
  activeSlots.set(projectId, current + 1);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = (activeSlots.get(projectId) ?? 1) - 1;
    if (next <= 0) activeSlots.delete(projectId);
    else activeSlots.set(projectId, next);
  };
}

export function activeStreamSlots(projectId: string): number {
  return activeSlots.get(projectId) ?? 0;
}
