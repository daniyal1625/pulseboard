import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { POST, OPTIONS } from "@/app/api/ingest/[writeKey]/route";
import { DAY_MS, MAX_BODY_BYTES } from "@/lib/constants";
import { getDb } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { RateLimiter, resetIngestRateLimiter, setIngestRateLimiter } from "@/lib/rate-limit";
import { createTestProject, insertRawEvents, type TestProject } from "./helpers";

const ANON = "anon-3f9a2c71-8b1d-4e0f-9a2b-7c6d5e4f3a21";

let project: TestProject;

function post(body: string, writeKey = project.writeKey, headers: Record<string, string> = {}) {
  const request = new Request(`http://localhost:3000/api/ingest/${writeKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
  });
  return POST(request, { params: Promise.resolve({ writeKey }) });
}

async function countRows(projectId = project.projectId) {
  const rows = await getDb().select({ id: events.id }).from(events).where(eq(events.projectId, projectId));
  return rows.length;
}

beforeAll(async () => {
  project = await createTestProject();
});

beforeEach(() => {
  resetIngestRateLimiter();
});

afterAll(async () => {
  resetIngestRateLimiter();
  await project.cleanup();
});

describe("ingest route CORS", () => {
  it("answers preflight without credentials", async () => {
    const response = OPTIONS();
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(response.headers.get("Access-Control-Allow-Headers")).toContain("Content-Type");
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });
});

describe("ingest route write path", () => {
  it("accepts a single event, a batch array and an events wrapper with 202", async () => {
    const single = await post(
      JSON.stringify({
        name: "page_view",
        anonymousId: ANON,
        timestamp: new Date().toISOString(),
        properties: { page: "/", device: "desktop" },
      }),
    );
    expect(single.status).toBe(202);
    expect(single.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(single.headers.get("Cache-Control")).toBe("no-store");
    expect(await single.json()).toEqual({ accepted: 1 });

    const batch = await post(
      JSON.stringify([
        { name: "page_view", anonymousId: ANON, properties: { page: "/pricing" } },
        { name: "signup_started", anonymousId: ANON, properties: { plan: "pro" } },
      ]),
    );
    expect(batch.status).toBe(202);
    expect(await batch.json()).toEqual({ accepted: 2 });

    const wrapped = await post(JSON.stringify({ events: [{ name: "checkout_completed", anonymousId: ANON }] }));
    expect(wrapped.status).toBe(202);
    expect(await wrapped.json()).toEqual({ accepted: 1 });

    expect(await countRows()).toBe(4);
  });

  it("rejects missing, malformed and unknown write keys without touching rows", async () => {
    const before = await countRows();

    const malformed = await post(JSON.stringify({ name: "page_view", anonymousId: ANON }), "too-short");
    expect(malformed.status).toBe(401);
    expect(malformed.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect((await malformed.json()).error.code).toBe("invalid_write_key");

    const unknownKey = "A".repeat(43);
    const unknown = await post(JSON.stringify({ name: "page_view", anonymousId: ANON }), unknownKey);
    expect(unknown.status).toBe(401);
    expect((await unknown.json()).error.code).toBe("invalid_write_key");

    expect(await countRows()).toBe(before);
  });

  it("rejects invalid JSON, invalid events, oversized batches and oversized bodies", async () => {
    const before = await countRows();

    const invalidJson = await post("{not json");
    expect(invalidJson.status).toBe(400);
    expect((await invalidJson.json()).error.code).toBe("invalid_json");

    const invalidEvent = await post(
      JSON.stringify({ name: "page_view", anonymousId: ANON, properties: { email: "nobody@example.test" } }),
    );
    expect(invalidEvent.status).toBe(400);
    expect((await invalidEvent.json()).error.code).toBe("invalid_event");
    expect((await (await post(
      JSON.stringify({ name: "page_view", anonymousId: ANON, properties: { deep: { a: { b: 1 } } } }),
    )).json()).error.message).toMatch(/max 2 levels/);

    const tooMany = await post(
      JSON.stringify(Array.from({ length: 101 }, () => ({ name: "page_view", anonymousId: ANON }))),
    );
    expect(tooMany.status).toBe(400);
    expect((await tooMany.json()).error.message).toMatch(/maximum is 100/);

    const oversized = await post(JSON.stringify({ name: "page_view", anonymousId: ANON, properties: { blob: "x".repeat(MAX_BODY_BYTES) } }));
    expect(oversized.status).toBe(413);
    expect((await oversized.json()).error.code).toBe("payload_too_large");

    const declaredOversized = await post("{}", project.writeKey, { "Content-Length": String(MAX_BODY_BYTES + 1) });
    expect(declaredOversized.status).toBe(413);

    const emptyBody = await post("");
    expect(emptyBody.status).toBe(400);
    expect((await emptyBody.json()).error.code).toBe("invalid_json");

    expect(await countRows()).toBe(before);
  });

  it("enforces the per-write-key request budget with 429 and Retry-After", async () => {
    setIngestRateLimiter(
      new RateLimiter({ requestBurst: 2, requestRefillPerSecond: 1, eventBurst: 100, eventRefillPerSecond: 1 }),
    );
    const body = JSON.stringify({ name: "page_view", anonymousId: ANON });
    expect((await post(body)).status).toBe(202);
    expect((await post(body)).status).toBe(202);

    const blocked = await post(body);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBe("1");
    expect(blocked.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect((await blocked.json()).error.code).toBe("rate_limited");
  });

  it("enforces the per-write-key event budget with 429", async () => {
    setIngestRateLimiter(
      new RateLimiter({ requestBurst: 100, requestRefillPerSecond: 100, eventBurst: 2, eventRefillPerSecond: 0.5 }),
    );
    const two = JSON.stringify([
      { name: "page_view", anonymousId: ANON },
      { name: "page_view", anonymousId: ANON },
    ]);
    expect((await post(two)).status).toBe(202);

    const blocked = await post(JSON.stringify({ name: "page_view", anonymousId: ANON }));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBe("2");
    expect((await blocked.json()).error.message).toMatch(/Event rate limit/);
  });

  it("prunes expired events opportunistically in bounded passes without rejecting the new write", async () => {
    const now = Date.now();
    await insertRawEvents(project.projectId, [
      {
        name: "expired_event",
        anonymousId: "anon-expired-0001",
        ts: new Date(now - 31 * DAY_MS),
        properties: { page: "/ancient" },
      },
    ]);

    const response = await post(JSON.stringify({ name: "page_view", anonymousId: ANON, properties: { page: "/" } }));
    expect(response.status).toBe(202);

    const remainingExpired = await getDb()
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.projectId, project.projectId), eq(events.name, "expired_event")));
    expect(remainingExpired).toHaveLength(0);
  });
});
