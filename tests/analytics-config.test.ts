import { describe, expect, it } from "vitest";

import {
  AnalyticsQueryError,
  BUCKET_MS,
  bucketCountFor,
  buildBucketStarts,
  floorToBucket,
  resolveAnalyticsQuery,
  resolveBucket,
} from "@/lib/analytics-config";
import { DAY_MS, HOUR_MS, MAX_BUCKETS, MINUTE_MS } from "@/lib/constants";

const NOW = new Date("2026-12-22T12:00:00.000Z");

describe("resolveBucket", () => {
  const cases = [
    { label: "15m", rangeMs: 15 * MINUTE_MS, unit: "minute", count: 15 },
    { label: "1h", rangeMs: HOUR_MS, unit: "minute", count: 60 },
    { label: "24h", rangeMs: DAY_MS, unit: "hour", count: 24 },
    { label: "7d", rangeMs: 7 * DAY_MS, unit: "hour", count: 168 },
    // 30 days back from noon UTC starts at 00:00 UTC, so the partial current day adds one bucket.
    { label: "30d", rangeMs: 30 * DAY_MS, unit: "day", count: 31 },
    { label: "365d", rangeMs: 365 * DAY_MS, unit: "day", count: 366 },
  ];

  it.each(cases)("auto picks $label -> $unit ($count points)", ({ rangeMs, unit, count }) => {
    const from = NOW.getTime() - rangeMs;
    const resolved = resolveBucket(from, NOW.getTime(), "auto");
    expect(resolved.bucket).toBe(unit);
    expect(resolved.bucketCount).toBe(count);
    expect(resolved.bucketCount).toBeLessThanOrEqual(MAX_BUCKETS);
  });

  it("coarsens explicit preferences that would exceed the point cap", () => {
    expect(resolveBucket(NOW.getTime() - DAY_MS, NOW.getTime(), "minute").bucket).toBe("hour");
    expect(resolveBucket(NOW.getTime() - 30 * DAY_MS, NOW.getTime(), "hour").bucket).toBe("day");
    expect(resolveBucket(NOW.getTime() - 20 * DAY_MS, NOW.getTime(), "hour").bucket).toBe("hour");
    expect(resolveBucket(NOW.getTime() - 7 * DAY_MS, NOW.getTime(), "day").bucket).toBe("day");
  });

  it("never returns more than the point cap across awkward alignments", () => {
    for (const requested of ["auto", "minute", "hour", "day"] as const) {
      for (const offset of [0, 1, 59_999, 3_600_000 - 1, 86_400_000 - 1]) {
        const to = NOW.getTime() + offset;
        for (const rangeMs of [1, 15 * MINUTE_MS, DAY_MS - 1, DAY_MS, 24.5 * HOUR_MS, 499 * DAY_MS]) {
          const resolved = resolveBucket(to - rangeMs, to, requested);
          expect(resolved.bucketCount).toBeGreaterThan(0);
          expect(resolved.bucketCount).toBeLessThanOrEqual(MAX_BUCKETS);
        }
      }
    }
  });

  it("throws when even daily buckets cannot satisfy the cap", () => {
    expect(() => resolveBucket(0, 600 * DAY_MS, "auto")).toThrow(AnalyticsQueryError);
    expect(() => buildBucketStarts(0, 501 * DAY_MS, BUCKET_MS.day)).toThrow(/500-point cap/);
  });
});

describe("bucket helpers", () => {
  it("counts and lists bucket starts in UTC", () => {
    const from = Date.parse("2026-12-22T09:17:00.000Z");
    const to = Date.parse("2026-12-22T12:00:00.000Z");
    expect(bucketCountFor(from, to, HOUR_MS)).toBe(3);
    const starts = buildBucketStarts(from, to, HOUR_MS);
    expect(starts.map((ms) => new Date(ms).toISOString())).toEqual([
      "2026-12-22T09:00:00.000Z",
      "2026-12-22T10:00:00.000Z",
      "2026-12-22T11:00:00.000Z",
    ]);
    expect(floorToBucket(Date.parse("2026-12-22T09:17:00.000Z"), DAY_MS)).toBe(
      Date.parse("2026-12-22T00:00:00.000Z"),
    );
  });

  it("handles exact boundaries and tiny ranges", () => {
    const to = NOW.getTime();
    expect(bucketCountFor(to - DAY_MS, to, HOUR_MS)).toBe(24);
    expect(bucketCountFor(to - 1, to, MINUTE_MS)).toBe(1);
    expect(bucketCountFor(to, to, MINUTE_MS)).toBe(0);
  });
});

describe("resolveAnalyticsQuery", () => {
  it("accepts a custom range and auto-selects the bucket", () => {
    const resolved = resolveAnalyticsQuery(
      {
        from: "2026-12-22T06:00:00.000Z",
        to: "2026-12-22T12:00:00.000Z",
      },
      { now: NOW, retentionDays: 30 },
    );
    expect(resolved.rangeMs).toBe(6 * HOUR_MS);
    expect(resolved.bucket).toBe("minute");
    expect(resolved.bucketCount).toBe(360);
    expect(resolved.clamped).toBe(false);
  });

  it("clamps ranges older than retention and ranges ending in the future", () => {
    const start = new Date(NOW.getTime() - 45 * DAY_MS).toISOString();
    const end = new Date(NOW.getTime() + 2 * HOUR_MS).toISOString();
    const resolved = resolveAnalyticsQuery({ from: start, to: end }, { now: NOW, retentionDays: 30 });
    expect(resolved.clamped).toBe(true);
    expect(resolved.toMs).toBe(NOW.getTime());
    expect(resolved.fromMs).toBe(NOW.getTime() - 30 * DAY_MS);
    expect(resolved.rangeMs).toBe(30 * DAY_MS);
    expect(resolved.bucket).toBe("day");
  });

  it("caps an oversized custom range at the retention window and 500 points", () => {
    const resolved = resolveAnalyticsQuery(
      {
        from: new Date(NOW.getTime() - 900 * DAY_MS).toISOString(),
        to: NOW.toISOString(),
        bucket: "minute",
      },
      { now: NOW, retentionDays: 365 },
    );
    expect(resolved.clamped).toBe(true);
    expect(resolved.rangeMs).toBe(365 * DAY_MS);
    expect(resolved.bucket).toBe("day");
    expect(resolved.bucketCount).toBeLessThanOrEqual(MAX_BUCKETS);
  });

  it("rejects ranges that are empty or entirely outside retention", () => {
    expect(() =>
      resolveAnalyticsQuery({ from: NOW.toISOString(), to: NOW.toISOString() }, { now: NOW }),
    ).toThrow(/earlier than/);
    const tooOldFrom = new Date(NOW.getTime() - 50 * DAY_MS).toISOString();
    const tooOldTo = new Date(NOW.getTime() - 40 * DAY_MS).toISOString();
    expect(() => resolveAnalyticsQuery({ from: tooOldFrom, to: tooOldTo }, { now: NOW, retentionDays: 30 })).toThrow(
      /outside the retention/,
    );
  });

  it("defaults to the last 24 hours when from/to are omitted", () => {
    const resolved = resolveAnalyticsQuery({}, { now: NOW, retentionDays: 30 });
    expect(resolved.fromMs).toBe(NOW.getTime() - DAY_MS);
    expect(resolved.toMs).toBe(NOW.getTime());
    expect(resolved.bucket).toBe("hour");
  });

  it("supports epoch milliseconds as query timestamps", () => {
    const resolved = resolveAnalyticsQuery(
      { from: String(NOW.getTime() - HOUR_MS), to: String(NOW.getTime()) },
      { now: NOW },
    );
    expect(resolved.rangeMs).toBe(HOUR_MS);
  });

  it("validates property filters and keys without interpolating arbitrary input", () => {
    for (const badKey of [
      "page) OR 1=1 --",
      "props->>'page'",
      "has space",
      "a".repeat(65),
      "k;drop table events",
      "",
    ]) {
      expect(() =>
        resolveAnalyticsQuery(
          {
            from: NOW.toISOString().replace("12:00", "11:00"),
            to: NOW.toISOString(),
            propKey: badKey,
            propValue: "desktop",
          },
          { now: NOW },
        ),
      ).toThrow(AnalyticsQueryError);
    }

    expect(() =>
      resolveAnalyticsQuery(
        {
          from: "2026-12-22T11:00:00Z",
          to: "2026-12-22T12:00:00Z",
          propKey: "page",
        },
        { now: NOW },
      ),
    ).toThrow(/together/);

    expect(() =>
      resolveAnalyticsQuery(
        {
          from: "2026-12-22T11:00:00Z",
          to: "2026-12-22T12:00:00Z",
          propValue: "desktop",
        },
        { now: NOW },
      ),
    ).toThrow(/together/);

    // Values are data, never SQL structure, so punctuation is allowed as a bound string.
    const resolved = resolveAnalyticsQuery(
      {
        from: "2026-12-22T11:00:00Z",
        to: "2026-12-22T12:00:00Z",
        propKey: "page",
        propValue: "x' OR '1'='1",
        breakdownKey: "a.b-c_1",
        name: "page_view",
      },
      { now: NOW },
    );
    expect(resolved.propValue).toBe("x' OR '1'='1");
    expect(resolved.breakdownKey).toBe("a.b-c_1");
    expect(resolved.name).toBe("page_view");
  });

  it("rejects invalid filter values and timestamps", () => {
    expect(() => resolveAnalyticsQuery({ from: "not-a-date", to: NOW.toISOString() }, { now: NOW })).toThrow(
      /from must be/,
    );
    expect(() =>
      resolveAnalyticsQuery(
        { from: "2026-12-22T11:00:00Z", to: "2026-12-22T12:00:00Z", name: "bad name!" },
        { now: NOW },
      ),
    ).toThrow(/invalid characters/);
    expect(() =>
      resolveAnalyticsQuery(
        { from: "2026-12-22T11:00:00Z", to: "2026-12-22T12:00:00Z", bucket: "week" as never },
        { now: NOW },
      ),
    ).toThrow(AnalyticsQueryError);
  });
});
