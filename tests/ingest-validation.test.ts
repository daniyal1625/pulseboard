import { describe, expect, it } from "vitest";

import { DAY_MS, MAX_BATCH_EVENTS } from "@/lib/constants";
import {
  IngestValidationError,
  extractRawEvents,
  parseEventTimestamp,
  validateIngestPayload,
} from "@/lib/ingest";

const NOW = new Date("2026-12-22T12:00:00.000Z");
const OPTIONS = { now: NOW, retentionDays: 30 };
const ANON = "anon-3f9a2c71-8b1d-4e0f-9a2b-7c6d5e4f3a21";

function event(overrides: Record<string, unknown> = {}) {
  return { name: "page_view", anonymousId: ANON, ...overrides };
}

describe("parseEventTimestamp", () => {
  it("parses ISO-8601 with Z and numeric offsets", () => {
    expect(parseEventTimestamp("2026-12-22T12:00:00Z")).toBe(NOW.getTime());
    expect(parseEventTimestamp("2026-12-22T14:00:00+02:00")).toBe(NOW.getTime());
    expect(parseEventTimestamp("2026-12-22T06:30:00-05:30")).toBe(NOW.getTime());
    expect(parseEventTimestamp("2026-12-22T12:00:00.123456Z")).toBe(NOW.getTime() + 123);
  });

  it("accepts epoch milliseconds", () => {
    expect(parseEventTimestamp(NOW.getTime())).toBe(NOW.getTime());
    expect(parseEventTimestamp(0)).toBe(0);
  });

  it("rejects loose, invalid and rolled-over dates", () => {
    expect(parseEventTimestamp("2026-12-22")).toBeNull();
    expect(parseEventTimestamp("2026-12-22T12:00:00")).toBeNull();
    expect(parseEventTimestamp("2026-02-31T12:00:00Z")).toBeNull();
    expect(parseEventTimestamp("2026-13-01T12:00:00Z")).toBeNull();
    expect(parseEventTimestamp("2026-12-22T25:00:00Z")).toBeNull();
    expect(parseEventTimestamp("yesterday")).toBeNull();
    expect(parseEventTimestamp(1.5)).toBeNull();
    expect(parseEventTimestamp(-1)).toBeNull();
    expect(parseEventTimestamp(Number.NaN)).toBeNull();
  });
});

describe("extractRawEvents", () => {
  it("accepts a single event, an array and an events wrapper", () => {
    const single = event();
    expect(extractRawEvents(single)).toEqual([single]);
    expect(extractRawEvents([single, single])).toHaveLength(2);
    expect(extractRawEvents({ events: [single, single] })).toHaveLength(2);
  });

  it("rejects empty batches and non-array events wrappers", () => {
    expect(() => extractRawEvents([])).toThrow(IngestValidationError);
    expect(() => extractRawEvents({ events: [] })).toThrow(IngestValidationError);
    expect(() => extractRawEvents({ events: "nope" })).toThrow(IngestValidationError);
  });
});

describe("validateIngestPayload", () => {
  it("validates a single event and defaults timestamp to now", () => {
    const [result] = validateIngestPayload(
      event({ properties: { page: "/", device: "desktop", score: 4, flag: true, nothing: null } }),
      OPTIONS,
    );
    expect(result.name).toBe("page_view");
    expect(result.anonymousId).toBe(ANON);
    expect(result.ts.toISOString()).toBe(NOW.toISOString());
    expect(result.properties).toEqual({ page: "/", device: "desktop", score: 4, flag: true, nothing: null });
  });

  it("accepts one level of nested scalar properties (two levels total)", () => {
    const [result] = validateIngestPayload(
      event({ properties: { context: { page: "/pricing", slot: 3, ok: false } } }),
      OPTIONS,
    );
    expect(result.properties).toEqual({ context: { page: "/pricing", slot: 3, ok: false } });
  });

  it("accepts timestamp as ISO string or epoch milliseconds", () => {
    const iso = validateIngestPayload(event({ timestamp: "2026-12-22T11:59:00Z" }), OPTIONS);
    expect(iso[0].ts.toISOString()).toBe("2026-12-22T11:59:00.000Z");
    const epoch = validateIngestPayload(event({ timestamp: NOW.getTime() - 1000 }), OPTIONS);
    expect(epoch[0].ts.getTime()).toBe(NOW.getTime() - 1000);
  });

  it("rejects missing or unknown fields (no hidden PII slots)", () => {
    expect(() => validateIngestPayload({ anonymousId: ANON }, OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload({ name: "page_view" }, OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload(event({ email: "nobody@example.test" }), OPTIONS)).toThrow(
      /Unrecognized key|unrecognized/i,
    );
    expect(() => validateIngestPayload("not-an-object", OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload(null, OPTIONS)).toThrow(IngestValidationError);
  });

  it("rejects invalid event names and anonymous ids", () => {
    expect(() => validateIngestPayload(event({ name: "" }), OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload(event({ name: "a".repeat(121) }), OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload(event({ name: "<script>" }), OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload(event({ name: " page_view" }), OPTIONS)).not.toThrow();
    expect(() => validateIngestPayload(event({ anonymousId: "short" }), OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload(event({ anonymousId: "a".repeat(129) }), OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload(event({ anonymousId: "bad id with spaces" }), OPTIONS)).toThrow(
      IngestValidationError,
    );
  });

  it("rejects timestamps too far in the future or older than retention", () => {
    expect(() =>
      validateIngestPayload(event({ timestamp: NOW.getTime() + 5 * 60_000 + 1 }), OPTIONS),
    ).toThrow(/future/);
    expect(() =>
      validateIngestPayload(event({ timestamp: NOW.getTime() - 30 * DAY_MS - 1 }), OPTIONS),
    ).toThrow(/retention/);
    expect(() => validateIngestPayload(event({ timestamp: NOW.getTime() + 5 * 60_000 }), OPTIONS)).not.toThrow();
    expect(() =>
      validateIngestPayload(event({ timestamp: NOW.getTime() - 30 * DAY_MS }), OPTIONS),
    ).not.toThrow();
    expect(() => validateIngestPayload(event({ timestamp: "2026-02-31T12:00:00Z" }), OPTIONS)).toThrow(/timestamp/);
  });

  it("rejects arrays, deep nesting and non-scalar leaves", () => {
    expect(() => validateIngestPayload(event({ properties: { tags: ["a", "b"] } }), OPTIONS)).toThrow(/arrays/);
    expect(() =>
      validateIngestPayload(event({ properties: { a: { b: { c: 1 } } } }), OPTIONS),
    ).toThrow(/max 2 levels/);
    expect(() => validateIngestPayload(event({ properties: { a: { b: [1] } } }), OPTIONS)).toThrow(/arrays/);
    expect(() => validateIngestPayload(event({ properties: { list: [] } }), OPTIONS)).toThrow(/arrays/);
    expect(() => validateIngestPayload(event({ properties: "nope" }), OPTIONS)).toThrow(IngestValidationError);
    expect(() => validateIngestPayload(event({ properties: [] }), OPTIONS)).toThrow(IngestValidationError);
  });

  it("rejects prototype-pollution and PII-looking property keys", () => {
    const protoPayload = JSON.parse(
      '{"name":"page_view","anonymousId":"' + ANON + '","properties":{"__proto__":{"polluted":true}}}',
    );
    expect(() => validateIngestPayload(protoPayload, OPTIONS)).toThrow(/not allowed/);
    expect(() => validateIngestPayload(event({ properties: { constructor: "x" } }), OPTIONS)).toThrow(/not allowed/);
    expect(() => validateIngestPayload(event({ properties: { prototype: "x" } }), OPTIONS)).toThrow(/not allowed/);
    expect(() =>
      validateIngestPayload(event({ properties: { context: { ["__proto__"]: 1 } } }), OPTIONS),
    ).toThrow(IngestValidationError);

    expect(() => validateIngestPayload(event({ properties: { email: "nobody@example.test" } }), OPTIONS)).toThrow(/personal data/);
    expect(() => validateIngestPayload(event({ properties: { "user-agent": "x" } }), OPTIONS)).toThrow(/personal data/);
    expect(() => validateIngestPayload(event({ properties: { phoneNumber: "123" } }), OPTIONS)).toThrow(/personal data/);
    expect(() => validateIngestPayload(event({ properties: { phone_number: "123" } }), OPTIONS)).toThrow(/personal data/);
    expect(() => validateIngestPayload(event({ properties: { [">bad key"]: 1 } }), OPTIONS)).toThrow(/match/);
    expect(() => validateIngestPayload(event({ properties: { ["k".repeat(65)]: 1 } }), OPTIONS)).toThrow(/match/);
  });

  it("enforces size and count caps on properties", () => {
    const manyKeys = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, i]));
    expect(() => validateIngestPayload(event({ properties: manyKeys }), OPTIONS)).toThrow(/at most 24/);
    expect(() =>
      validateIngestPayload(event({ properties: { text: "x".repeat(241) } }), OPTIONS),
    ).toThrow(/240 characters/);
    const big = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, "x".repeat(240)]));
    expect(() => validateIngestPayload(event({ properties: big }), OPTIONS)).toThrow(/2048 bytes/);
  });

  it("accepts batches up to 100 events and rejects 101", () => {
    const events = Array.from({ length: MAX_BATCH_EVENTS }, (_, i) =>
      event({ anonymousId: `${ANON}-${i}` }),
    );
    expect(validateIngestPayload(events, OPTIONS)).toHaveLength(MAX_BATCH_EVENTS);
    expect(validateIngestPayload({ events }, OPTIONS)).toHaveLength(MAX_BATCH_EVENTS);
    expect(() => validateIngestPayload([...events, event()], OPTIONS)).toThrow(/maximum is 100/);
  });

  it("reports the failing index in a batch", () => {
    try {
      validateIngestPayload([event(), event({ name: "bad name!" })], OPTIONS);
      expect.unreachable("expected validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(IngestValidationError);
      expect((error as IngestValidationError).index).toBe(1);
      expect((error as Error).message).toMatch(/Event 1:/);
    }
  });
});
