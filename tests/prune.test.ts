import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DAY_MS } from "@/lib/constants";
import { getDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { pruneOldEvents, retentionCutoff } from "@/lib/prune";
import { createTestProject, insertRawEvents, type TestProject } from "./helpers";

let project: TestProject;
let otherProject: TestProject;

const NOW = new Date("2026-12-22T12:00:00.000Z");
const CUTOFF = retentionCutoff(NOW, 30);

async function countEvents(projectId: string, onlyOld?: boolean) {
  const rows = await getDb()
    .select({ id: events.id, ts: events.ts })
    .from(events)
    .where(eq(events.projectId, projectId));
  const oldCount = rows.filter((row) => row.ts.getTime() < CUTOFF.getTime()).length;
  if (onlyOld === undefined) return rows.length;
  return onlyOld ? oldCount : rows.length - oldCount;
}

beforeAll(async () => {
  project = await createTestProject();
  otherProject = await createTestProject();

  const oldTs = new Date(NOW.getTime() - 40 * DAY_MS);
  await insertRawEvents(
    project.projectId,
    Array.from({ length: 12 }, (_, i) => ({
      name: "old_event",
      anonymousId: `visitor-old-${i}`,
      ts: new Date(oldTs.getTime() + i * 60_000),
      properties: { page: "/old" },
    })),
  );
  await insertRawEvents(project.projectId, [
    { name: "fresh_event", anonymousId: "visitor-fresh-1", ts: new Date(NOW.getTime() - 60_000) },
    { name: "fresh_event", anonymousId: "visitor-fresh-2", ts: new Date(NOW.getTime() - 30_000) },
  ]);
  await insertRawEvents(otherProject.projectId, [
    { name: "other_old_event", anonymousId: "visitor-other-old", ts: oldTs },
    { name: "other_fresh_event", anonymousId: "visitor-other-fresh", ts: new Date(NOW.getTime() - 1000) },
  ]);
});

afterAll(async () => {
  await project.cleanup();
  await otherProject.cleanup();
});

describe("pruneOldEvents", () => {
  it("computes the retention cutoff", () => {
    expect(CUTOFF.toISOString()).toBe(new Date(NOW.getTime() - 30 * DAY_MS).toISOString());
  });

  it("deletes at most the bounded batch size and leaves fresh events untouched", async () => {
    expect(await pruneOldEvents(project.projectId, CUTOFF, 5)).toBe(5);
    expect(await countEvents(project.projectId, true)).toBe(7);
    expect(await countEvents(project.projectId, false)).toBe(2);

    expect(await pruneOldEvents(project.projectId, CUTOFF, 5)).toBe(5);
    expect(await countEvents(project.projectId, true)).toBe(2);
    expect(await countEvents(project.projectId, false)).toBe(2);

    expect(await pruneOldEvents(project.projectId, CUTOFF, 5000)).toBe(2);
    expect(await countEvents(project.projectId, true)).toBe(0);
    expect(await countEvents(project.projectId, false)).toBe(2);

    expect(await pruneOldEvents(project.projectId, CUTOFF, 5000)).toBe(0);
  });

  it("never prunes another project's events", async () => {
    expect(await countEvents(otherProject.projectId, true)).toBe(1);
    expect(await countEvents(otherProject.projectId, false)).toBe(1);
    expect(await pruneOldEvents(project.projectId, CUTOFF, 5000)).toBe(0);
    expect(await countEvents(otherProject.projectId, true)).toBe(1);
  });

  it("deletes events older than the cutoff even when the requested limit is oversized", async () => {
    const scratch = await createTestProject();
    try {
      await insertRawEvents(
        scratch.projectId,
        Array.from({ length: 3 }, (_, i) => ({
          name: "expired",
          anonymousId: `visitor-expired-${i}`,
          ts: new Date(CUTOFF.getTime() - (i + 1) * 1000),
        })),
      );
      // ts exactly at the cutoff is kept; older-than-cutoff rows are removed.
      await insertRawEvents(scratch.projectId, [
        { name: "at_cutoff", anonymousId: "visitor-at-cutoff", ts: CUTOFF },
      ]);
      const removed = await pruneOldEvents(scratch.projectId, CUTOFF, 10_000_000);
      expect(removed).toBe(3);
      expect(await countEvents(scratch.projectId)).toBe(1);
    } finally {
      await scratch.cleanup();
    }
  });
});
