import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  SSE_HEADERS,
  acquireStreamSlot,
  activeStreamSlots,
  fetchEventsAfter,
  formatSseData,
  formatSseRetry,
  getLatestEventId,
  parseStreamFilters,
  summarizeTick,
} from "@/lib/stream";
import { createTestProject, insertRawEvents, type TestProject } from "./helpers";

const NOW = new Date("2026-12-22T12:00:00.000Z");
const EMPTY_FILTERS = { name: null, propKey: null, propValue: null };

describe("stream frame helpers", () => {
  it("formats SSE frames and retry hints", () => {
    const frame = formatSseData({ type: "ready", projectId: "p1" });
    expect(frame.startsWith("data: ")).toBe(true);
    expect(frame.endsWith("\n\n")).toBe(true);
    expect(JSON.parse(frame.slice("data: ".length).trim())).toEqual({ type: "ready", projectId: "p1" });
    expect(formatSseRetry(3000)).toBe("retry: 3000\n\n");
    expect(SSE_HEADERS["Content-Type"]).toContain("text/event-stream");
    expect(SSE_HEADERS["Cache-Control"]).toContain("no-cache");
    expect(SSE_HEADERS["X-Accel-Buffering"]).toBe("no");
  });

  it("summarizes ticks with counts and name/ts summaries only", () => {
    const rows = [
      { id: 1, name: "page_view", ts: new Date("2026-12-22T11:59:58.000Z"), anonymousId: "secret-visitor", properties: { email: "secret@example.test" } },
      { id: 2, name: "checkout_completed", ts: new Date("2026-12-22T11:59:59.000Z"), anonymousId: "secret-visitor-2", properties: { page: "/secret" } },
      { id: 3, name: "page_view", ts: new Date("2026-12-22T12:00:00.000Z"), anonymousId: "secret-visitor-3", properties: { page: "/pricing" } },
    ];

    // Extra fields are present at runtime but must never be copied into the frame.
    const tick = summarizeTick(rows as never, NOW.getTime());
    expect(tick).toEqual({
      type: "tick",
      at: "2026-12-22T12:00:00.000Z",
      count: 3,
      byName: { page_view: 2, checkout_completed: 1 },
      latest: [
        { name: "page_view", ts: "2026-12-22T11:59:58.000Z" },
        { name: "checkout_completed", ts: "2026-12-22T11:59:59.000Z" },
        { name: "page_view", ts: "2026-12-22T12:00:00.000Z" },
      ],
    });

    const serialized = formatSseData(tick);
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("anonymousId");
    expect(serialized).not.toContain("properties");
    expect(serialized).not.toContain("/pricing");
    expect(serialized).not.toContain("/secret");
    expect(Object.keys(tick).sort()).toEqual(["at", "byName", "count", "latest", "type"]);
    for (const item of tick.latest) expect(Object.keys(item).sort()).toEqual(["name", "ts"]);
  });

  it("handles empty ticks and bounds the latest list", () => {
    const empty = summarizeTick([], NOW.getTime());
    expect(empty).toEqual({
      type: "tick",
      at: "2026-12-22T12:00:00.000Z",
      count: 0,
      byName: {},
      latest: [],
    });

    const many = Array.from({ length: 12 }, (_, i) => ({
      id: i + 1,
      name: i % 2 === 0 ? "page_view" : "search_performed",
      ts: new Date(NOW.getTime() - (12 - i) * 1000),
    }));
    const tick = summarizeTick(many, NOW.getTime());
    expect(tick.count).toBe(12);
    expect(tick.byName).toEqual({ page_view: 6, search_performed: 6 });
    expect(tick.latest).toHaveLength(8);
    expect(tick.latest[0].ts).toBe(new Date(NOW.getTime() - 8 * 1000).toISOString());
    expect(tick.latest[7].ts).toBe(new Date(NOW.getTime() - 1000).toISOString());
  });

  it("handles event names that collide with Object prototype keys safely", () => {
    const tick = summarizeTick(
      [
        { id: 1, name: "constructor", ts: NOW },
        { id: 2, name: "constructor", ts: NOW },
        { id: 3, name: "toString", ts: NOW },
      ],
      NOW.getTime(),
    );
    expect(tick.byName).toEqual({ constructor: 2, toString: 1 });
  });
});

describe("parseStreamFilters", () => {
  it("parses valid filters and empty params", () => {
    expect(parseStreamFilters(new URLSearchParams())).toEqual(EMPTY_FILTERS);
    expect(
      parseStreamFilters(new URLSearchParams("name=page_view&propKey=device&propValue=desktop")),
    ).toEqual({ name: "page_view", propKey: "device", propValue: "desktop" });
    expect(parseStreamFilters(new URLSearchParams("name=&propKey=&propValue="))).toEqual(EMPTY_FILTERS);
  });

  it("rejects malformed or incomplete property filters", () => {
    expect(() => parseStreamFilters(new URLSearchParams("name=bad name!"))).toThrow(/invalid characters/);
    expect(() => parseStreamFilters(new URLSearchParams("propKey=page"))).toThrow(/together/);
    expect(() => parseStreamFilters(new URLSearchParams("propValue=desktop"))).toThrow(/together/);
    expect(() => parseStreamFilters(new URLSearchParams("propKey=page)%20OR%201=1--&propValue=x"))).toThrow();
  });
});

describe("stream connection slots", () => {
  it("caps concurrent streams per project and releases idempotently", () => {
    const id = `slot-test-${Date.now()}-${Math.random()}`;
    const releaseA = acquireStreamSlot(id, 2);
    const releaseB = acquireStreamSlot(id, 2);
    expect(releaseA).not.toBeNull();
    expect(releaseB).not.toBeNull();
    expect(acquireStreamSlot(id, 2)).toBeNull();
    expect(activeStreamSlots(id)).toBe(2);

    releaseA!();
    releaseA!(); // second call is a no-op
    expect(activeStreamSlots(id)).toBe(1);
    const releaseC = acquireStreamSlot(id, 2);
    expect(releaseC).not.toBeNull();
    releaseB!();
    releaseC!();
    expect(activeStreamSlots(id)).toBe(0);
  });
});

describe("stream cursor queries", () => {
  let alpha: TestProject;
  let beta: TestProject;

  beforeAll(async () => {
    alpha = await createTestProject();
    beta = await createTestProject();

    await insertRawEvents(alpha.projectId, [
      { name: "page_view", anonymousId: "visitor-a1", ts: new Date(NOW.getTime() - 4000), properties: { device: "desktop", page: "/" } },
      { name: "signup_started", anonymousId: "visitor-a2", ts: new Date(NOW.getTime() - 3000), properties: { device: "mobile", page: "/pricing" } },
      { name: "page_view", anonymousId: "visitor-a1", ts: new Date(NOW.getTime() - 2000), properties: { device: "mobile", page: "/docs" } },
      { name: "checkout_completed", anonymousId: "visitor-a3", ts: new Date(NOW.getTime() - 1000), properties: { device: "desktop", page: "/checkout" } },
    ]);
    await insertRawEvents(beta.projectId, [
      { name: "beta_only", anonymousId: "visitor-b1", ts: new Date(NOW.getTime() - 500), properties: { device: "desktop" } },
    ]);
  });

  afterAll(async () => {
    await alpha.cleanup();
    await beta.cleanup();
  });

  it("fetches only cursor-newer rows for the scoped project and selects no payload columns", async () => {
    const all = await fetchEventsAfter(alpha.projectId, 0, EMPTY_FILTERS, 500);
    expect(all.map((row) => row.name)).toEqual([
      "page_view",
      "signup_started",
      "page_view",
      "checkout_completed",
    ]);
    for (const row of all) {
      expect(Object.keys(row).sort()).toEqual(["id", "name", "ts"]);
      expect("properties" in row).toBe(false);
      expect("anonymousId" in row).toBe(false);
    }

    const latest = await getLatestEventId(alpha.projectId);
    expect(latest).toBe(all[all.length - 1].id);

    const afterCursor = await fetchEventsAfter(alpha.projectId, all[1].id, EMPTY_FILTERS, 500);
    expect(afterCursor.map((row) => row.name)).toEqual(["page_view", "checkout_completed"]);
    expect(await fetchEventsAfter(alpha.projectId, latest, EMPTY_FILTERS, 500)).toEqual([]);
  });

  it("bounds batch size and applies name/property filters with bound parameters", async () => {
    const limited = await fetchEventsAfter(alpha.projectId, 0, EMPTY_FILTERS, 2);
    expect(limited).toHaveLength(2);

    const named = await fetchEventsAfter(alpha.projectId, 0, { name: "page_view", propKey: null, propValue: null });
    expect(named.map((row) => row.name)).toEqual(["page_view", "page_view"]);

    const desktop = await fetchEventsAfter(alpha.projectId, 0, {
      name: null,
      propKey: "device",
      propValue: "desktop",
    });
    expect(desktop.map((row) => row.name)).toEqual(["page_view", "checkout_completed"]);

    const injected = await fetchEventsAfter(alpha.projectId, 0, {
      name: null,
      propKey: "device",
      propValue: "desktop' OR '1'='1",
    });
    expect(injected).toEqual([]);
  });

  it("never returns another project's rows or cursor state", async () => {
    const betaRows = await fetchEventsAfter(beta.projectId, 0, EMPTY_FILTERS, 500);
    expect(betaRows.map((row) => row.name)).toEqual(["beta_only"]);
    const alphaRows = await fetchEventsAfter(alpha.projectId, 0, EMPTY_FILTERS, 500);
    expect(alphaRows.map((row) => row.name)).not.toContain("beta_only");
    expect(await getLatestEventId(beta.projectId)).toBe(betaRows[0].id);
    expect(await getLatestEventId(alpha.projectId)).toBe(alphaRows[alphaRows.length - 1].id);
    expect(alphaRows.map((row) => row.id)).not.toContain(betaRows[0].id);
  });
});
