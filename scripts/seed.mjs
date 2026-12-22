#!/usr/bin/env node
/**
 * Generates realistic, fully anonymous product-analytics traffic and stores it
 * in a fresh demo workspace. The printed adopt link signs this browser into
 * that workspace; no personal data is created or stored.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

import pg from "pg";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const EVENT_DEFS = [
  { name: "page_view", weight: 42 },
  { name: "product_viewed", weight: 20 },
  { name: "search_performed", weight: 10 },
  { name: "signup_started", weight: 7 },
  { name: "checkout_started", weight: 5 },
  { name: "checkout_completed", weight: 3 },
];

const PAGES = [
  ["/", 20],
  ["/pricing", 14],
  ["/features", 12],
  ["/docs", 13],
  ["/integrations", 9],
  ["/blog", 10],
  ["/changelog", 6],
  ["/dashboard", 9],
  ["/security", 4],
  ["/templates", 3],
];

const PLANS = [
  ["free", 58],
  ["starter", 20],
  ["pro", 15],
  ["scale", 7],
];

const DEVICES = [
  ["desktop", 56],
  ["mobile", 37],
  ["tablet", 7],
];

const SOURCES = [
  ["organic", 34],
  ["direct", 24],
  ["referral", 16],
  ["social", 15],
  ["newsletter", 11],
];

const SEARCH_RESULTS = [0, 2, 4, 8, 12, 18, 24, 36, 48];

// UTC hour-of-day multipliers: quiet overnight, busy late morning and evening.
const HOUR_WEIGHTS = [
  0.18, 0.12, 0.1, 0.09, 0.1, 0.16, 0.32, 0.55, 0.78, 0.95, 1.08, 1.12,
  1.0, 0.92, 0.95, 1.0, 1.04, 1.1, 1.22, 1.3, 1.24, 1.05, 0.74, 0.42,
];

function parseArgs(argv) {
  const options = {
    events: 42_000,
    days: 30,
    deterministic: false,
    baseUrl: (process.env.APP_URL ?? "").trim() || "http://localhost:3000",
  };

  for (const arg of argv) {
    if (arg === "--deterministic") options.deterministic = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--events=")) options.events = Number(arg.slice("--events=".length));
    else if (arg.startsWith("--days=")) options.days = Number(arg.slice("--days=".length));
    else if (arg.startsWith("--base-url=")) options.baseUrl = arg.slice("--base-url=".length).replace(/\/+$/, "");
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function deriveWriteKey(ownerToken) {
  return createHmac("sha256", ownerToken).update("pulseboard:write-key:v1").digest("base64url");
}

function weightedPick(rng, entries) {
  const total = entries.reduce((sum, entry) => sum + entry[1], 0);
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return entries[entries.length - 1][0];
}

function pick(rng, values) {
  return values[Math.floor(rng() * values.length)];
}

function randomUuid(rng) {
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(rng() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function buildSeedEvents({ events, days, seed, nowMs = Date.now() }) {
  const rng = mulberry32(seed);
  const hours = days * 24;
  const todayStartUtc = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const currentHourStart = Math.floor(nowMs / HOUR_MS) * HOUR_MS;

  const spikeDaysAgo = new Set();
  if (days > 12) {
    spikeDaysAgo.add(8);
    spikeDaysAgo.add(20);
  }

  const hourBuckets = [];
  for (let index = 0; index < hours; index += 1) {
    const hoursAgo = hours - 1 - index;
    const startMs = currentHourStart - hoursAgo * HOUR_MS;
    const date = new Date(startMs);
    const hourOfDay = date.getUTCHours();
    const dayOfWeek = date.getUTCDay();
    const dayStart = Math.floor(startMs / DAY_MS) * DAY_MS;
    const daysAgo = Math.round((todayStartUtc - dayStart) / DAY_MS);
    const progress = hours > 1 ? index / (hours - 1) : 1;

    let weight = HOUR_WEIGHTS[hourOfDay] * (0.72 + 0.5 * progress);
    if (dayOfWeek === 0) weight *= 0.72;
    else if (dayOfWeek === 6) weight *= 0.66;
    else if (dayOfWeek === 5) weight *= 1.04;
    if (spikeDaysAgo.has(daysAgo)) weight *= daysAgo === 8 ? 1.9 : 1.55;

    const endMs = startMs + HOUR_MS;
    if (endMs > nowMs) {
      weight *= Math.max(0.02, (nowMs - startMs) / HOUR_MS);
    }

    hourBuckets.push({ startMs, weight });
  }

  const visitorCount = Math.max(400, Math.min(5000, Math.round(events / 10)));
  const visitors = Array.from({ length: visitorCount }, () => ({
    id: randomUuid(rng),
    plan: weightedPick(rng, PLANS),
    device: weightedPick(rng, DEVICES),
    source: weightedPick(rng, SOURCES),
  }));
  const coreCount = Math.max(50, Math.floor(visitorCount * 0.28));
  const eventWeightEntries = EVENT_DEFS.map((event) => [event.name, event.weight]);
  const hourWeightEntries = hourBuckets.map((bucket) => [bucket, bucket.weight]);

  const generated = new Array(events);
  for (let index = 0; index < events; index += 1) {
    const eventName = weightedPick(rng, eventWeightEntries);
    const hour = weightedPick(rng, hourWeightEntries);
    const maxOffset = Math.max(1, Math.min(HOUR_MS, nowMs - hour.startMs));
    const tsMs = Math.min(nowMs, hour.startMs + Math.floor(rng() * maxOffset));
    const visitor = rng() < 0.55 ? visitors[Math.floor(rng() * coreCount)] : pick(rng, visitors);
    const page = weightedPick(rng, PAGES);

    const properties = { plan: visitor.plan, device: visitor.device, source: visitor.source };
    if (eventName === "page_view" || eventName === "product_viewed") {
      properties.page = page;
      if (eventName === "product_viewed") properties.plan = rng() < 0.35 ? weightedPick(rng, PLANS) : visitor.plan;
    } else if (eventName === "search_performed") {
      properties.page = page;
      properties.result_count = pick(rng, SEARCH_RESULTS);
    } else if (eventName === "signup_started") {
      properties.plan = weightedPick(rng, PLANS);
    } else if (eventName === "checkout_completed") {
      properties.page = "/checkout";
    }

    generated[index] = { tsMs, name: eventName, anonymousId: visitor.id, properties };
  }

  generated.sort((a, b) => a.tsMs - b.tsMs);
  return generated.map((event) => ({
    name: event.name,
    anonymousId: event.anonymousId,
    ts: new Date(event.tsMs),
    receivedAt: new Date(event.tsMs),
    properties: event.properties,
  }));
}

async function insertBatches(client, projectId, rows, batchSize = 400) {
  const columns = 6;
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const placeholders = [];
    const params = [];
    for (let i = 0; i < batch.length; i += 1) {
      const row = batch[i];
      const base = i * columns;
      placeholders.push(
        `($${base + 1}::uuid, $${base + 2}, $${base + 3}, $${base + 4}::timestamptz, $${base + 5}::timestamptz, $${base + 6}::jsonb)`,
      );
      params.push(
        projectId,
        row.name,
        row.anonymousId,
        row.ts.toISOString(),
        row.receivedAt.toISOString(),
        JSON.stringify(row.properties),
      );
    }
    await client.query(
      `INSERT INTO events (project_id, name, anonymous_id, ts, received_at, properties) VALUES ${placeholders.join(", ")}`,
      params,
    );
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: npm run db:seed -- [--events=42000] [--days=30] [--deterministic] [--base-url=http://localhost:3000]");
    return;
  }

  const retentionDays = Number.parseInt(process.env.RETENTION_DAYS ?? "30", 10) || 30;
  if (!Number.isInteger(options.events) || options.events < 1 || options.events > 200_000) {
    throw new Error("--events must be an integer between 1 and 200000.");
  }
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > Math.min(retentionDays, 365)) {
    throw new Error(`--days must be an integer between 1 and ${Math.min(retentionDays, 365)} (the retention window).`);
  }

  const connectionString = (process.env.DATABASE_URL ?? "").trim();
  if (!connectionString) throw new Error("DATABASE_URL is required (copy .env.example to .env).");

  const seed = options.deterministic ? 0x50b0a2d : randomBytes(4).readUInt32LE(0);
  const nowMs = Date.now();
  const rows = buildSeedEvents({ events: options.events, days: options.days, seed, nowMs });
  const uniqueVisitors = new Set(rows.map((row) => row.anonymousId)).size;

  const ownerToken = randomBytes(32).toString("base64url");
  const writeKey = deriveWriteKey(ownerToken);
  const ownerTokenHash = sha256(ownerToken);
  const writeKeyHash = sha256(writeKey);

  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await client.query("BEGIN");
    const workspaceResult = await client.query(
      "INSERT INTO workspaces (owner_token_hash) VALUES ($1) RETURNING id",
      [ownerTokenHash],
    );
    const workspaceId = workspaceResult.rows[0].id;
    const projectResult = await client.query(
      "INSERT INTO projects (workspace_id, name, write_key_hash) VALUES ($1, $2, $3) RETURNING id",
      [workspaceId, "Demo project", writeKeyHash],
    );
    const projectId = projectResult.rows[0].id;
    await insertBatches(client, projectId, rows);
    await client.query("COMMIT");

    console.log(`Seeded ${rows.length.toLocaleString("en-US")} events for ${uniqueVisitors.toLocaleString("en-US")} anonymous visitors across ${options.days} days.`);
    console.log("Event mix: page_view, product_viewed, search_performed, signup_started, checkout_started, checkout_completed.");
    console.log(`PRNG seed: ${seed}${options.deterministic ? " (deterministic)" : ""}`);
    console.log("");
    console.log("Open this local demo link to adopt the seeded workspace (keep it to yourself):");
    console.log(`  ${options.baseUrl}/api/adopt?token=${ownerToken}`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main().catch((error) => {
    console.error("Seed failed:", error instanceof Error ? error.message : "unknown error");
    process.exit(1);
  });
}
