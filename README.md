# PulseBoard

[![CI](https://github.com/daniyal1625/pulseboard/actions/workflows/ci.yml/badge.svg)](https://github.com/daniyal1625/pulseboard/actions/workflows/ci.yml)

**An event-ingest API and real-time product-analytics dashboard without the tracking baggage.**

PulseBoard is a self-contained portfolio demo: POST anonymous product events to a write-only ingest API, then watch event volume, unique visitors, top events, property breakdowns and a live pulse update in a zoomable dashboard. No accounts, no cookies beyond one signed anonymous-workspace token, no IP or user-agent storage, and no PII fields by design.

**Live demo:** <https://pulseboard-gold.vercel.app> · **Source:** <https://github.com/daniyal1625/pulseboard>

![PulseBoard dashboard with live pulse and seeded data](docs/screenshots/dashboard.png)

| Filtered + breakdown drill-down | Drag-to-zoom window | Mobile |
| --- | --- | --- |
| ![Event filter and device property filter applied](docs/screenshots/dashboard-filtered.png) | ![Chart zoomed into a custom window](docs/screenshots/dashboard-zoom.png) | ![Mobile layout](docs/screenshots/mobile.png) |

> **Live demo:** <https://pulseboard-gold.vercel.app>. Each visitor gets a fresh anonymous workspace, so the first visit starts empty: click **Send test event** to watch KPIs and the live stream react, or run the seed generator locally (below) for a full month of traffic. The primary self-host path is the Docker Compose setup below; see [Deploying](#deploying) for the serverless notes.

---

## What it does

- **Anonymous workspace** — the first dashboard visit provisions a workspace + demo project and sets an HMAC-signed, `HttpOnly`, `SameSite=Lax` (and `Secure` in production) cookie. No sign-up, no login. Postgres stores only SHA-256 hashes of the owner token and write key.
- **Ingest API** — `POST /api/ingest/<write-key>` accepts a single event, a JSON array, or `{ "events": [...] }` (up to 100 events per request). Valid events get a fast `202`; permissive CORS because the key is write-only.
- **Aggregations over Postgres** — UTC `date_trunc` buckets, unique visitors, total events, previous-period comparison, top events, breakdown by any top-level scalar property, all via parameterized Drizzle queries with no unbounded scans.
- **Filters** — time presets (`15m`, `1h`, `24h`, `7d`, `30d`) plus a custom range picker, event-name chips, and `key = value` property filters with removable pills.
- **Live updates** — SSE stream (`/api/stream`) delivers aggregate deltas and latest event summaries (event name + timestamp only) every 2 seconds with heartbeats. If SSE drops, the dashboard switches to 3-second polling automatically and periodically retries SSE.
- **Dashboard UI** — KPI cards with sparklines, a custom SVG time-series chart with hover tooltips and drag-to-zoom, top-events ranking, property breakdown with drill-down, live pulse + latest events feed, pause/resume, and a copyable cURL/JavaScript event snippet.
- **Seed generator** — writes 42,000 realistic, fully anonymous events over 30 days (default) with weekday/hourly patterns and spike days, and prints a local adopt link. Deterministic mode is available for reproducible demos/tests.

### Out of scope for v1

Accounts/teams, funnels/retention/cohorts, session replay, alerts/email, CSV export, a dashboard builder, multi-project UI, and geo/IP analytics.

---

## Architecture

```
Browser (Next.js App Router, React 19, custom SVG charts)
  │  pb_session cookie = ownerToken.HMAC-SHA256(ownerToken, SESSION_SECRET)
  │
  ├─ GET  /api/session     → provision/lookup workspace + project, return write key + ingest URL
  ├─ GET  /api/analytics   → session-scoped, parameterized aggregate queries
  ├─ GET  /api/stream      → session-scoped SSE (2s ticks, 15s heartbeat, aggregates only)
  ├─ GET  /api/adopt       → seed-script magic link: sets cookie for a seeded workspace
  ├─ GET  /api/health      → SELECT 1 liveness probe
  └─ POST /api/ingest/[key]→ write-only, CORS-open, token-bucket limited, bounded body
          │
          ▼
     PostgreSQL (Drizzle ORM, node-postgres)
       workspaces ──< projects ──< events
       (stores SHA-256 hashes of owner token / write key; events are append-only)
```

Key source locations:

| Path | Purpose |
| --- | --- |
| `app/api/ingest/[writeKey]/route.ts` | Ingest route: key check → size cap → JSON parse → validation → rate limit → insert → bounded prune → `202` |
| `lib/ingest.ts` | Strict event/property validation, timestamp parsing, PII/prototype-key rejection |
| `lib/analytics-config.ts` | Query parsing, retention clamping, bucket auto-resolution (`≤ 500` points) |
| `lib/analytics.ts` | All aggregate SQL (totals, previous period, series, top events, breakdown) |
| `lib/stream.ts`, `app/api/stream/route.ts` | SSE cursor batching, tick summaries, slot cap, backpressure handling |
| `lib/projects.ts`, `lib/session.ts` | Token hashing/signing, deterministic write-key derivation, cookie session |
| `lib/rate-limit.ts`, `lib/prune.ts` | In-memory token buckets per write key; bounded retention deletes |
| `middleware.ts`, `next.config.ts` | Per-request CSP nonce + security headers |
| `components/dashboard/` | Dashboard client components (chart, cards, filters, ingest panel) |
| `scripts/seed.mjs` | Anonymous traffic generator + adopt-link printer |
| `scripts/preflight.mjs`, `scripts/migrate.mjs` | Startup env validation and Drizzle migrations |
| `tests/` | 85 Vitest tests across 9 files (unit + real-Postgres integration) |

### Event model and indexes

`events` stores only what analytics needs: `project_id`, `name`, `anonymous_id`, `ts` (event time, `timestamptz`), `received_at` (server insert time), and `properties` (`jsonb`, size- and shape-capped). No IP, user-agent, referrer, cookie id, or free-form metadata is stored or logged.

| Index | Serves |
| --- | --- |
| `events_project_ts_idx (project_id, ts)` | Totals, previous-period comparison, series buckets, retention prune, breakdown scans within a window |
| `events_project_name_ts_idx (project_id, name, ts)` | Event-name filtered totals/series and the facet top-events query |
| `events_project_ts_anonymous_idx (project_id, ts, anonymous_id)` | Per-bucket and per-window `count(DISTINCT anonymous_id)` |
| `events_project_id_idx (project_id, id)` | SSE cursor batches (`id > cursor ORDER BY id`) and initial `MAX(id)` |

### Aggregation notes

- **UTC buckets** — `date_trunc($unit, ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`; the API and UI label every bucket explicitly as UTC. `bucket=auto` picks the finest of minute → hour → day that yields `≤ 500` points (custom ranges are clamped to the retention window and to `now`).
- **Visitors** — `count(DISTINCT anonymous_id)` within the filtered window and within each bucket; the KPI “Events / visitor” uses the window totals.
- **Top events** — grouped by name under the property/time scope (independent of the event-name focus, so you can switch focus from the list), ordered by count, `LIMIT 8`. A window function `(SUM(count(*)) OVER ())::int` returns the facet total for accurate share percentages without an extra scan.
- **Breakdown** — scalar property keys are discovered with `CROSS JOIN LATERAL jsonb_object_keys(...)` filtered to `jsonb_typeof IN ('string','number','boolean')`, capped at 10 keys. Values for the selected key use `properties ->> $key` with `jsonb_typeof` guarding against nested objects/nulls, ordered by count, `LIMIT 8`; the response also includes the count of events carrying that scalar key so the UI can show coverage and an “Other values” remainder.
- **Parameterization** — every user-supplied value (project id, range, name, property key, property value, selected breakdown key) is a bound parameter in Drizzle `sql` templates and is validated first (`name` and property keys must match `^[a-zA-Z0-9_.-]{1,64}$` / the event-name pattern). User input is never concatenated into SQL or into JSON paths.
- **Guards** — range clamped to `[now − RETENTION_DAYS, now]`, bucket count capped at 500, top-event rows at 8, breakdown keys at 10 and values at 8, batch/prune limits bounded. Invalid ranges return `400` with a clear message.

### Live updates

- `GET /api/stream` authenticates the session cookie **before** opening the stream, validates the same filters as analytics, and caps concurrent streams per project (6 slots). Each stream starts from the project's current `MAX(id)` and polls for rows with `id > cursor` every 2 seconds (batch limit 500).
- Tick frames contain only `{ type, at, count, byName, latest: [{ name, ts }] }`: aggregate counts and event names/timestamps — never raw properties or anonymous ids. Heartbeats are sent every 15 seconds; the stream closes on client disconnect (`request.signal` abort or stream cancel) and releases its slot.
- Backpressure: if the stream's internal queue is full (`desiredSize <= 0`), a tick is skipped rather than queued unbounded, and the cursor only advances when a frame was actually enqueued.
- Client behavior: `EventSource` → live optimistic updates to the visible series/top-events/KPIs and a live pulse sparkline; a reconciliation refetch runs 1.4 s after a tick with activity and every 20 s, and only applies live deltas when the selected window ends near “now”. On stream error the client closes `EventSource`, switches to **3-second polling** of `/api/analytics` (feeding the pulse from snapshot deltas), and retries SSE every ~15 s.

---

## Quick start

### Prerequisites

- Node.js ≥ 22.12 (CI uses Node 22)
- Docker Desktop/Engine (recommended path) **or** a PostgreSQL 14+ database

### 0. Get the code

```bash
git clone https://github.com/daniyal1625/pulseboard.git
cd pulseboard
```

### 1. Configure environment

```bash
cp .env.example .env
# Generate a strong signing secret and put it in SESSION_SECRET:
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

`.env` is git-ignored; `.env.example` contains placeholders only. In production the app refuses to boot if `SESSION_SECRET` is missing, shorter than 32 characters, low-variety, or still a placeholder.

### 2. Run the Docker self-host (primary path)

```bash
docker compose up -d --build
```

This starts Postgres (`postgres:17-alpine`, published on host port **5433** by default so it can coexist with a host Postgres on 5432) and the `web` container. On start the container runs `scripts/preflight.mjs` → `scripts/migrate.mjs` → the standalone Next.js server. Open <http://localhost:3000>.

Seed a demo workspace with a realistic month of traffic and open the printed adopt link:

```bash
docker compose exec web node scripts/seed.mjs
# or from the host, using the published DB port:
npm run db:seed
```

Host port / password overrides: `POSTGRES_PORT`, `APP_PORT`, `POSTGRES_PASSWORD` (see `.env.example`).

### 2b. Or run locally without Docker

Requires a reachable Postgres (for example a local server on `postgres://pulseboard:pulseboard@localhost:5433/pulseboard`; `npm run db:up` starts only the compose `db` service).

```bash
npm ci
npm run db:migrate
npm run db:seed          # prints an adopt link like http://localhost:3000/api/adopt?token=…
npm run dev              # http://localhost:3000
```

A first visit without an adopt link auto-provisions an empty anonymous workspace, so you can also just open the dashboard and click **Send test event**.

### Seed generator

```bash
node scripts/seed.mjs --events=42000 --days=30 [--deterministic] [--base-url=http://localhost:3000]
```

- `--events` 1–200,000 (default 42,000), `--days` 1–`RETENTION_DAYS` (default 30).
- Event mix: `page_view`, `product_viewed`, `search_performed`, `signup_started`, `checkout_started`, `checkout_completed` with properties `page`, `plan`, `device`, `source`, `results`.
- Traffic varies by UTC hour, weekday vs. weekend, with gradual growth and a few spike days. `anonymousId`s are random hex-ish ids; nothing personal is generated.
- `--deterministic` fixes the PRNG so the default run always produces the same 42,000 events / 4,159 anonymous visitors (PRNG seed `84609581`).
- The script inserts into a fresh workspace and prints an `/api/adopt?token=…` link (keep it local). Adopting sets the same signed cookie the dashboard uses.

---

## Ingest API

`POST /api/ingest/<write-key>` · `Content-Type: application/json` · CORS `*` (POST, OPTIONS)

Accepted body shapes:

```jsonc
// 1. a single event
{ "name": "signup_completed", "anonymousId": "anon-5f2c9a1e-7b3d-4c8a-9e1f-2a6b7c8d9e0f",
  "properties": { "plan": "pro", "device": "desktop", "source": "organic" } }

// 2. a JSON array (1–100 events)
[ { "name": "page_view", "anonymousId": "anon-…" } ]

// 3. an events wrapper (1–100 events)
{ "events": [ { "name": "page_view", "anonymousId": "anon-…" } ] }
```

- `timestamp` is optional: ISO-8601 **with a timezone** (e.g. `2026-01-01T12:00:00Z` or `+05:00`) or epoch milliseconds. Missing timestamps are assigned by the server. Invalid dates are rejected. Timestamps more than **5 minutes** in the future or older than the retention window are rejected.
- Responses: `202 { "accepted": n }` on success; errors are `{ "error": { "code", "message" } }` with `400` invalid JSON/event, `401` bad write key, `413` body too large, `429` rate limited (with `Retry-After`), `500` unexpected server error.

```bash
# Single line, PowerShell-ready
curl.exe -X POST "http://localhost:3000/api/ingest/<write-key>" -H "Content-Type: application/json" -d '{"name":"signup_completed","anonymousId":"anon-5f2c9a1e-7b3d-4c8a-9e1f-2a6b7c8d9e0f","properties":{"plan":"pro","device":"desktop","source":"organic"}}'
```

```js
await fetch("http://localhost:3000/api/ingest/<write-key>", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    name: "signup_completed",
    anonymousId: "anon-" + crypto.randomUUID(),
    properties: { plan: "pro", device: "desktop", source: "organic" },
  }),
});
```

### Validation and limits

| Rule | Limit / behavior |
| --- | --- |
| Request body | ≤ 64 KB (checked from `Content-Length` and while streaming) |
| Batch size | 1–100 events; the whole request is rejected if any event is invalid |
| Event shape | Strict objects: only `name`, `anonymousId`, `timestamp`, `properties` |
| `name` | `^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$` (max 120 chars) |
| `anonymousId` | 8–128 chars of `[a-zA-Z0-9_.:-]` — expect a random client-generated id |
| `properties` | ≤ 24 top-level keys, keys match `^[a-zA-Z0-9_.-]{1,64}$`, serialized ≤ 2 KB |
| Property values | String (≤ 240 chars), finite number, boolean, null, or a one-level nested object (≤ 24 keys, scalar values). Arrays and deeper nesting are rejected. |
| Forbidden keys | `__proto__`, `constructor`, `prototype` rejected at event, property and nested levels (pre-scanned as own keys before schema parsing) |
| PII-like keys | Rejected outright, e.g. `email`, `phone`, `mobile`, `address`, `ip`, `userAgent`, `firstName`, `lastName`, `password`, `secret`, `token`, `ssn`, `creditCard` (matched on normalized key names) |
| Rate limit (per write key, in-memory) | Requests: burst **100**, refill **100/s**. Events: burst **6,000**, refill **100/s** (6,000 events/min sustained) |
| Retention | Default 30 days (`RETENTION_DAYS`, 1–365); after each accepted batch a best-effort delete removes ≤ 5,000 expired rows for that project |

There is no read endpoint keyed by the write key, and the write key is derived as `HMAC-SHA256(key=ownerToken, "pulseboard:write-key:v1")` (base64url). Only `SHA-256(writeKey)` is stored. The dashboard recomputes the key from the owner token in its `HttpOnly` cookie; the ingest route resolves the project by hashing the presented key and matching `projects.write_key_hash`.

---

## Security and privacy

Full audit report: [`docs/SECURITY-AUDIT.md`](docs/SECURITY-AUDIT.md).

- **Zero personal data** — the schema has no name/email/IP/user-agent/referrer columns; ingest rejects PII-like property keys; no request bodies, headers, IPs or write keys are logged; seeds generate only generic values.
- **Session security** — 256-bit random owner token, HMAC-SHA256 signature verified with `timingSafeEqual`; cookie is `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/`. Postgres stores only token/write-key hashes.
- **Strict project scoping** — `/api/analytics`, `/api/stream`, `/api/session` always derive the project from the verified session cookie; ingest resolves the project only from the hashed write key. Integration tests cover cross-project isolation (analytics, stream summaries, prune, write keys).
- **Parameterized queries** — all filters/breakdown keys are validated and bound as parameters; no string-interpolated SQL or JSON paths.
- **Security headers** — nonce-based CSP with `strict-dynamic` (per-request nonce set in middleware and applied by Next.js), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, no `X-Powered-By`. HSTS belongs at the TLS-terminating host/proxy.
- **No dangerous sinks** — no `dangerouslySetInnerHTML`, no SSRF-capable fetches, React escaping everywhere.
- **Bounded work** — 64 KB bodies, 100-event batches, 500 buckets, 6,000-row prune batches, 6 SSE slots per project, 500-row stream batches, in-memory limiter size cap.
- **Production preflight** — `instrumentation.ts` validates env on boot and exits the process on failure; `scripts/preflight.mjs` does the same for the container entrypoint.

---

## Testing and CI

```bash
npm run lint        # ESLint (flat config, next/core-web-vitals)
npm run typecheck   # tsc --noEmit, strict
npm test            # Vitest: 85 tests in 9 files (needs DATABASE_URL or TEST_DATABASE_URL)
npm run build       # Next.js production build
npm run audit:prod  # npm audit --omit=dev (0 vulnerabilities)
```

Tests run against real Postgres using uniquely named workspaces, migrating first via `tests/global-setup.ts`, and clean up after themselves. Coverage highlights:

| File | Focus |
| --- | --- |
| `tests/ingest-validation.test.ts` (16) | Payload shapes/batches, name & id patterns, timestamp parsing/skew/retention, property depth/arrays/size, prototype-pollution keys, PII keys |
| `tests/ingest-route.test.ts` (7) | Route behavior: key format/unknown key, body cap, CORS preflight, batches, rate-limit `429` |
| `tests/analytics-config.test.ts` (19) | Query validation, clamping to retention/now, bucket auto-resolution and caps, filter key regex, timestamp parsing |
| `tests/analytics-db.test.ts` (13) | Real-SQL totals/visitors, zero-filled buckets, top events + share totals, scalar-only breakdowns, name/property filters, previous period |
| `tests/ownership.test.ts` (4) | Cross-project isolation: analytics, stream rows/summaries, prune, write-key lookup |
| `tests/stream.test.ts` (10) | Filter parsing, tick summaries (aggregates only), cursor batching, stream slot cap |
| `tests/rate-limit.test.ts` (6) | Token-bucket refill, burst limits, event budgets, `Retry-After`, key sweeping |
| `tests/prune.test.ts` (4) | Bounded deletion, project isolation, retention cutoff |
| `tests/session.test.ts` (6) | HMAC session signing/verification, malformed cookies, deterministic write-key derivation, env preflight |

GitHub Actions (`.github/workflows/ci.yml`) runs on pushes to `main` and pull requests with a `postgres:17-alpine` service: `npm ci` → lint → typecheck → test → build → `npm audit --omit=dev`.

The UI was additionally verified end-to-end with Playwright against both the dev server and the production standalone build (34 checks: chart hover/zoom/reset, event & property filters, breakdown key selector, time presets, custom range, send-test-event toast/live increment/reconcile, pause/resume, SSE-abort → polling fallback, mobile overflow, zero CSP violations, zero console errors).

---

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | `postgres://` or `postgresql://` connection string |
| `SESSION_SECRET` | Yes in production | ≥ 32 chars, ≥ 10 distinct characters, not a placeholder. Dev falls back to a built-in dev-only secret |
| `RETENTION_DAYS` | No (default `30`) | Integer 1–365. Oldest accepted event timestamp and pruning window |
| `APP_URL` | No | Public base URL used in ingest snippets and adopt links; inferred from request headers when empty |
| `TEST_DATABASE_URL` | No | Database used by `npm test`; falls back to `DATABASE_URL` |
| `POSTGRES_PORT` / `APP_PORT` / `POSTGRES_PASSWORD` | No | Docker Compose interpolation only (defaults `5433`, `3000`, `pulseboard`) |

---

## Deploying

### Self-host (primary)

`docker compose up -d --build` is the primary path and was verified end-to-end (image build, preflight, migrations, healthcheck, seed, adopt link, live dashboard). Put it behind a TLS-terminating reverse proxy with HSTS, set `APP_URL=https://your-domain` and a strong `SESSION_SECRET`, and make sure Postgres's published port is not exposed publicly.

### Serverless / platform hosts

The live demo is deployed on Vercel (Next.js serverless) with a Neon Postgres database provisioned through the Vercel Marketplace. The `DATABASE_URL` set by Neon is pooled and works with the app's `pg` pool unchanged.

- **SSE duration limits** — many serverless platforms cap a long-lived response. PulseBoard degrades gracefully: the browser closes the failed stream, switches to 3-second polling of `/api/analytics`, and retries SSE periodically. On the live Vercel deployment the SSE stream works for real-time ticks and the pill shows whether it is on `Live · SSE` or `Polling · 3s`.
- **Per-instance state** — the ingest token-bucket rate limiter and the SSE slot counter are in-memory per Node process. Run a single instance, or move those two small modules to a shared store (e.g. Redis/Postgres) before scaling horizontally. The Postgres pool is capped at 10 connections per instance.
- **Migrations** — run `npm run db:migrate` (or `node scripts/migrate.mjs`) as a release step against the production `DATABASE_URL`; serverless hosts don't use the container entrypoint. Seed with `npm run db:seed` if you want an adopt link to a pre-populated demo workspace.
- **HSTS** — set at the host/proxy, not in the app.

To deploy your own copy on Vercel:

```bash
vercel link            # or import https://github.com/daniyal1625/pulseboard in the Vercel dashboard
vercel install neon    # provisions a Neon Postgres database and sets DATABASE_URL on the project
# Set SESSION_SECRET (≥ 32 random chars), RETENTION_DAYS, and APP_URL=https://<your-domain> in Vercel,
# then run migrations + optional seed against the production DATABASE_URL (e.g. from `.env.local`):
DATABASE_URL_UNPOOLED="…" node scripts/migrate.mjs
vercel --prod
```

No provider credentials or deployment configs are committed to this repository.

---

## License

[MIT](LICENSE) © 2026 daniyal1625
