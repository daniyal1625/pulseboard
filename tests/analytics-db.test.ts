import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resolveAnalyticsQuery } from "@/lib/analytics-config";
import { runAnalyticsQuery } from "@/lib/analytics";
import { createTestProject, insertRawEvents, type TestProject } from "./helpers";

const FIXED_NOW = new Date("2026-12-22T12:00:00.000Z");
const RANGE = { from: "2026-12-22T09:00:00.000Z", to: "2026-12-22T12:00:00.000Z" };

let project: TestProject;

function resolve(extra: Partial<Parameters<typeof resolveAnalyticsQuery>[0]> = {}) {
  return resolveAnalyticsQuery(
    { ...RANGE, bucket: "hour", ...extra },
    { now: FIXED_NOW, retentionDays: 30 },
  );
}

async function analytics(extra: Partial<Parameters<typeof resolveAnalyticsQuery>[0]> = {}) {
  const query = resolve(extra);
  return runAnalyticsQuery(project.projectId, project.projectName, query, FIXED_NOW);
}

beforeAll(async () => {
  project = await createTestProject();
  await insertRawEvents(project.projectId, [
    // previous window [06:00, 09:00)
    {
      name: "page_view",
      anonymousId: "visitor-0009",
      ts: new Date("2026-12-22T07:00:00.000Z"),
      properties: { device: "desktop", plan: "free" },
    },
    {
      name: "page_view",
      anonymousId: "visitor-0007",
      ts: new Date("2026-12-22T08:59:00.000Z"),
      properties: { device: "mobile", plan: "free" },
    },
    // active window [09:00, 12:00)
    {
      name: "checkout_started",
      anonymousId: "visitor-0008",
      ts: new Date("2026-12-22T09:00:00.000Z"),
      properties: { device: "desktop", plan: "pro" },
    },
    {
      name: "page_view",
      anonymousId: "visitor-0001",
      ts: new Date("2026-12-22T09:05:00.000Z"),
      properties: { device: "desktop", page: "/", plan: "free" },
    },
    {
      name: "page_view",
      anonymousId: "visitor-0002",
      ts: new Date("2026-12-22T09:20:00.000Z"),
      properties: { device: "mobile", page: "/", plan: "free" },
    },
    {
      name: "signup_started",
      anonymousId: "visitor-0001",
      ts: new Date("2026-12-22T09:40:00.000Z"),
      properties: { device: "desktop", plan: "pro" },
    },
    {
      name: "page_view",
      anonymousId: "visitor-0001",
      ts: new Date("2026-12-22T10:10:00.000Z"),
      properties: { device: "desktop", page: "/pricing", plan: "pro" },
    },
    {
      name: "checkout_completed",
      anonymousId: "visitor-0003",
      ts: new Date("2026-12-22T10:30:00.000Z"),
      properties: { device: "mobile", plan: "pro", source: "organic" },
    },
    {
      name: "page_view",
      anonymousId: "visitor-0003",
      ts: new Date("2026-12-22T10:45:00.000Z"),
      properties: {
        device: "tablet",
        page: "/",
        plan: "free",
        flag: true,
        score: 42,
        nested: { a: 1 },
        nothing: null,
      },
    },
    {
      name: "search_performed",
      anonymousId: "visitor-0002",
      ts: new Date("2026-12-22T11:00:00.000Z"),
      properties: { device: "mobile", plan: "free" },
    },
    // outside [from, to): exactly at `to`
    {
      name: "page_view",
      anonymousId: "visitor-0006",
      ts: new Date("2026-12-22T12:00:00.000Z"),
      properties: { device: "desktop", plan: "free" },
    },
  ]);
});

afterAll(async () => {
  await project.cleanup();
});

describe("aggregation math", () => {
  it("computes totals, unique visitors and previous-period comparisons", async () => {
    const data = await analytics();
    expect(data.kpis).toEqual({
      totalEvents: 8,
      uniqueVisitors: 4,
      eventsPerVisitor: 2,
      previousTotalEvents: 2,
      previousUniqueVisitors: 2,
    });
    expect(data.range.bucket).toBe("hour");
    expect(data.range.bucketCount).toBe(3);
    expect(data.range.from).toBe("2026-12-22T09:00:00.000Z");
    expect(data.range.to).toBe("2026-12-22T12:00:00.000Z");
  });

  it("buckets events in UTC with zero-filled gaps and distinct visitors per bucket", async () => {
    const data = await analytics();
    expect(data.series).toEqual([
      { t: "2026-12-22T09:00:00.000Z", events: 4, visitors: 3 },
      { t: "2026-12-22T10:00:00.000Z", events: 3, visitors: 2 },
      { t: "2026-12-22T11:00:00.000Z", events: 1, visitors: 1 },
    ]);
  });

  it("computes top events over the facet scope (unaffected by the event-name filter)", async () => {
    const unfiltered = await analytics();
    expect(unfiltered.topEvents).toEqual([
      { name: "page_view", events: 4, visitors: 3 },
      { name: "checkout_completed", events: 1, visitors: 1 },
      { name: "checkout_started", events: 1, visitors: 1 },
      { name: "search_performed", events: 1, visitors: 1 },
      { name: "signup_started", events: 1, visitors: 1 },
    ]);

    const filtered = await analytics({ name: "page_view" });
    expect(filtered.topEvents).toEqual(unfiltered.topEvents);
    expect(filtered.topEventsTotal).toBe(8);
    expect(unfiltered.topEventsTotal).toBe(8);
    expect(filtered.kpis.totalEvents).toBe(4);
    expect(filtered.kpis.uniqueVisitors).toBe(3);
    expect(filtered.kpis.eventsPerVisitor).toBe(1.33);
  });

  it("applies the event-name filter to totals, series and breakdowns", async () => {
    const data = await analytics({ name: "page_view" });
    expect(data.filters.name).toBe("page_view");
    expect(data.series).toEqual([
      { t: "2026-12-22T09:00:00.000Z", events: 2, visitors: 2 },
      { t: "2026-12-22T10:00:00.000Z", events: 2, visitors: 2 },
      { t: "2026-12-22T11:00:00.000Z", events: 0, visitors: 0 },
    ]);
    expect(data.kpis.previousTotalEvents).toBe(2);
    expect(data.breakdown.key).toBe("device");
    expect(data.breakdown.values).toEqual([
      { value: "desktop", events: 2, visitors: 1 },
      { value: "mobile", events: 1, visitors: 1 },
      { value: "tablet", events: 1, visitors: 1 },
    ]);
  });

  it("breaks down by the most common scalar property and exposes key options", async () => {
    const data = await analytics();
    expect(data.breakdown.key).toBe("device");
    expect(data.breakdown.totalEvents).toBe(8);
    expect(data.breakdown.values).toEqual([
      { value: "desktop", events: 4, visitors: 2 },
      { value: "mobile", events: 3, visitors: 2 },
      { value: "tablet", events: 1, visitors: 1 },
    ]);
    expect(data.breakdown.keys).toEqual(["device", "plan", "page", "flag", "score", "source"]);
    expect(data.breakdown.keys).not.toContain("nested");
    expect(data.breakdown.keys).not.toContain("nothing");
  });

  it("supports explicit breakdown keys including booleans and numbers", async () => {
    const score = await analytics({ breakdownKey: "score" });
    expect(score.breakdown.key).toBe("score");
    expect(score.breakdown.values).toEqual([{ value: "42", events: 1, visitors: 1 }]);

    const flag = await analytics({ breakdownKey: "flag" });
    expect(flag.breakdown.values).toEqual([{ value: "true", events: 1, visitors: 1 }]);
  });

  it("never breaks down nested or null properties", async () => {
    const nested = await analytics({ breakdownKey: "nested" });
    expect(nested.breakdown.key).toBe("nested");
    expect(nested.breakdown.values).toEqual([]);
    expect(nested.breakdown.keys).toContain("nested");

    const nothing = await analytics({ breakdownKey: "nothing" });
    expect(nothing.breakdown.values).toEqual([]);
  });

  it("applies top-level scalar property filters and filters breakdown options", async () => {
    const data = await analytics({ propKey: "device", propValue: "desktop" });
    expect(data.kpis.totalEvents).toBe(4);
    expect(data.kpis.uniqueVisitors).toBe(2);
    expect(data.kpis.previousTotalEvents).toBe(1);
    expect(data.topEvents).toEqual([
      { name: "page_view", events: 2, visitors: 1 },
      { name: "checkout_started", events: 1, visitors: 1 },
      { name: "signup_started", events: 1, visitors: 1 },
    ]);
    expect(data.series.map((point) => point.events)).toEqual([3, 1, 0]);
    expect(data.breakdown.values).toEqual([{ value: "desktop", events: 4, visitors: 2 }]);
    expect(data.breakdown.keys).toEqual(["device", "plan", "page"]);
  });

  it("filters by boolean and numeric scalar values as text", async () => {
    expect((await analytics({ propKey: "flag", propValue: "true" })).kpis.totalEvents).toBe(1);
    expect((await analytics({ propKey: "score", propValue: "42" })).kpis.totalEvents).toBe(1);
    expect((await analytics({ propKey: "score", propValue: "43" })).kpis.totalEvents).toBe(0);
    expect((await analytics({ propKey: "nested", propValue: '{"a": 1}' })).kpis.totalEvents).toBe(0);
  });

  it("combines event-name and property filters", async () => {
    const data = await analytics({ name: "page_view", propKey: "device", propValue: "desktop" });
    expect(data.kpis.totalEvents).toBe(2);
    expect(data.kpis.uniqueVisitors).toBe(1);
    expect(data.series.map((point) => point.events)).toEqual([1, 1, 0]);
    expect(data.breakdown.values).toEqual([{ value: "desktop", events: 2, visitors: 1 }]);
  });

  it("returns an empty-but-valid snapshot for zero matches", async () => {
    const data = await analytics({ name: "does_not_exist" });
    expect(data.kpis.totalEvents).toBe(0);
    expect(data.kpis.uniqueVisitors).toBe(0);
    expect(data.kpis.eventsPerVisitor).toBe(0);
    expect(data.series.map((point) => point.events)).toEqual([0, 0, 0]);
    expect(data.topEvents).toHaveLength(5);
    expect(data.breakdown.key).toBeNull();
    expect(data.breakdown.values).toEqual([]);
  });

  it("returns exact zero-match results for an event name absent from the project", async () => {
    const data = await analytics({ name: "other_project_event" });
    expect(data.kpis.totalEvents).toBe(0);
    expect(data.topEvents).toHaveLength(5);
  });
});

describe("property-filter parameterization", () => {
  it("treats SQL-looking values as plain data, never as query structure", async () => {
    const scratch = await createTestProject();
    try {
      await insertRawEvents(scratch.projectId, [
        {
          name: "page_view",
          anonymousId: "visitor-sqli-1",
          ts: new Date("2026-12-22T10:00:00.000Z"),
          properties: { device: "x' OR '1'='1", page: "/docs" },
        },
        {
          name: "page_view",
          anonymousId: "visitor-sqli-2",
          ts: new Date("2026-12-22T10:05:00.000Z"),
          properties: { device: "desktop", page: "/" },
        },
      ]);

      const payloadValue = "x' OR '1'='1";
      const query = resolveAnalyticsQuery(
        { ...RANGE, bucket: "hour", propKey: "device", propValue: payloadValue },
        { now: FIXED_NOW, retentionDays: 30 },
      );
      const data = await runAnalyticsQuery(scratch.projectId, scratch.projectName, query, FIXED_NOW);
      expect(data.kpis.totalEvents).toBe(1);
      expect(data.kpis.uniqueVisitors).toBe(1);
      expect(data.breakdown.values).toEqual([{ value: payloadValue, events: 1, visitors: 1 }]);

      const dropValue = "'; DROP TABLE events; --";
      const dropQuery = resolveAnalyticsQuery(
        { ...RANGE, bucket: "hour", propKey: "device", propValue: dropValue },
        { now: FIXED_NOW, retentionDays: 30 },
      );
      const dropData = await runAnalyticsQuery(scratch.projectId, scratch.projectName, dropQuery, FIXED_NOW);
      expect(dropData.kpis.totalEvents).toBe(0);

      // The table is still there and the unfiltered count is unchanged.
      const allQuery = resolveAnalyticsQuery({ ...RANGE, bucket: "hour" }, { now: FIXED_NOW, retentionDays: 30 });
      const allData = await runAnalyticsQuery(scratch.projectId, scratch.projectName, allQuery, FIXED_NOW);
      expect(allData.kpis.totalEvents).toBe(2);
    } finally {
      await scratch.cleanup();
    }
  });
});
