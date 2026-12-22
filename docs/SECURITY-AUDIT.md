# PulseBoard — Security & Privacy Audit

**Date:** 2026-12-22
**Scope:** initial v1 implementation in this repository (Next.js 15 App Router, route handlers, Drizzle/PostgreSQL, dashboard client, seed/migration scripts, Docker packaging, CI).
**Method:** manual code review of every route, library and client component, plus automated tests, production-header inspection, a production boot-refusal check, an end-to-end Playwright pass against the production standalone build, and dependency audit.

**Result:** no high or critical findings. No personal data is collected, stored or logged. All non-negotiable controls from the brief are implemented and verified; residual risks are listed at the end.

---

## 1. Data minimization and privacy

| Control | Implementation | Evidence |
| --- | --- | --- |
| No PII columns | `events` stores only `project_id`, `name`, `anonymous_id`, `ts`, `received_at`, `properties`; `workspaces`/`projects` store UUIDs, a display name, timestamps and SHA-256 hashes of the owner token / write key | `lib/db/schema.ts`, `drizzle/0000_clever_post.sql` |
| No IP / user-agent / referrer storage | Ingest never reads `request.ip`, `x-forwarded-for`, `user-agent`, `referer` or cookies; only `Content-Length`, body and the route param are used | `app/api/ingest/[writeKey]/route.ts` |
| No sensitive logging | Error paths log fixed strings or `error.message` only (DB/config errors); request bodies, headers, IPs and write keys are never logged; the ingest catch block deliberately logs only “Ingest failed: unexpected server error” | `app/api/*/route.ts` (4 `console.error` calls reviewed) |
| PII-like properties rejected | Property keys are normalized (lowercase, strip non-alphanumerics) and rejected if they match `email`, `phone`, `mobile`, `address`, `ip`, `useragent`, `firstname`, `lastname`, `fullname`, `password`, `passwd`, `secret`, `token`, `ssn`, `creditcard`, `cardnumber`, etc. | `lib/ingest.ts` (`PII_KEYS`, `assertPropertyKey`), `tests/ingest-validation.test.ts` |
| Anonymous seed data | UUID-style `anonymousId`s, generic properties (`page`, `plan`, `device`, `source`, `results`), no names/emails/IPs | `scripts/seed.mjs` |
| Bounded retention | Default 30 days (`RETENTION_DAYS`, 1–365). Each accepted ingest triggers a best-effort delete of ≤ 5,000 expired rows for that project; timestamps older than retention are rejected at ingest | `lib/prune.ts`, `app/api/ingest/[writeKey]/route.ts`, `tests/prune.test.ts`, `tests/ingest-validation.test.ts` |
| No raw properties in live stream | The SSE path selects only `id`, `name`, `ts` and emits tick payloads with counts, `byName`, and `latest: [{ name, ts }]`. Anonymous ids and properties never enter the stream. Polling fallback only calls the aggregate `/api/analytics` endpoint | `lib/stream.ts` (`fetchEventsAfter`, `summarizeTick`), `tests/stream.test.ts` |

## 2. Authentication, sessions and capabilities

| Control | Implementation | Evidence |
| --- | --- | --- |
| Anonymous workspace session | 256-bit random owner token; cookie `pb_session = ownerToken.HMAC_SHA256(ownerToken, SESSION_SECRET)` | `lib/projects.ts` (`newOwnerToken`, `signSessionToken`, `verifySessionToken`) |
| Constant-time MAC check | Signature verified with `timingSafeEqual`, length + format checks, max 256-char cookie, malformed values rejected | `lib/projects.ts`, `tests/session.test.ts` |
| Cookie flags | `HttpOnly`, `SameSite=Lax`, `Secure` when `NODE_ENV=production`, `Path=/`, 1-year `Max-Age` | `lib/session.ts` (`sessionCookieOptions`) |
| No plaintext secrets in DB | Workspace lookup by `SHA-256(ownerToken)`; project lookup by `SHA-256(writeKey)`. The write key itself is derived deterministically as `HMAC-SHA256(key=ownerToken, "pulseboard:write-key:v1")` so the authenticated dashboard can recompute it from the cookie without storing it | `lib/projects.ts`, `app/api/session/route.ts`, `tests/session.test.ts` |
| Write key is write-only | The write key unlocks only `POST /api/ingest/<key>`; no read/manage endpoint accepts it | `app/api/ingest/[writeKey]/route.ts` |
| Adopt link | Seed script prints `/api/adopt?token=…`; the route validates token format, looks up the hash, sets the signed cookie and 303-redirects with `Cache-Control: no-store` and `Referrer-Policy: no-referrer` | `app/api/adopt/route.ts` |
| Production config refusal | `getServerEnv()` rejects missing/short (< 32)/low-variety (< 10 distinct chars)/placeholder `SESSION_SECRET`, missing or non-Postgres `DATABASE_URL`, and invalid `RETENTION_DAYS`; `instrumentation.ts` logs and calls `process.exit(1)`; `scripts/preflight.mjs` mirrors this for the container entrypoint | `lib/env.ts`, `instrumentation.ts`, `scripts/preflight.mjs`, `tests/session.test.ts` |

Verified preflight behavior (production mode):

- empty `SESSION_SECRET` → exit 1
- `replace-with-at-least-32-random-characters` → exit 1
- 40 × `a` (low variety) → exit 1
- strong 32+ char secret → “Preflight OK”
- `next start`/standalone boot with a short secret → logs `PulseBoard configuration error: SESSION_SECRET must be …` and exits with code 1 (does not serve requests)

## 3. Authorization and project isolation

| Control | Implementation | Evidence |
| --- | --- | --- |
| Dashboard APIs scoped by session | `/api/analytics` and `/api/stream` read the project exclusively from `getSessionProject()` and return `401` without a valid cookie; no project identifier is accepted from the client | `app/api/analytics/route.ts`, `app/api/stream/route.ts`, `lib/session.ts` |
| Ingest scoped by write-key hash | The project is resolved only via `findProjectByWriteKey` (SHA-256 hash lookup); invalid format returns `401` before any DB lookup | `app/api/ingest/[writeKey]/route.ts`, `lib/projects.ts` |
| Cross-project isolation tests | Analytics totals/series/top/breakdown, stream rows and summaries, prune, and write-key lookup are all exercised with two workspaces to prove project B cannot see or delete project A's events | `tests/ownership.test.ts`, `tests/analytics-db.test.ts`, `tests/stream.test.ts`, `tests/prune.test.ts` |

## 4. Ingest API hardening

Order of checks: write-key format → declared `Content-Length` → key lookup → per-request token bucket → streaming body read with 64 KB cap → JSON parse → strict validation → per-event token bucket → insert → best-effort bounded prune → `202 { accepted }`. Errors: `{ error: { code, message } }` with `Cache-Control: no-store`.

| Control | Limit / behavior | Evidence |
| --- | --- | --- |
| Body cap | 64 KB, enforced from header and while reading the stream (`BodyTooLargeError` → `413`) | `lib/http.ts` (`readBodyWithLimit`), `tests/ingest-route.test.ts` |
| Batch cap | 1–100 events; array or `{ events: [...] }`; empty batches rejected | `lib/ingest.ts`, `tests/ingest-validation.test.ts` |
| Strict event schema | `.strict()` object: only `name`, `anonymousId`, `timestamp?`, `properties?` | `lib/ingest.ts` |
| Name / id patterns | `name`: `^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$`; `anonymousId`: 8–128 chars of `[a-zA-Z0-9_.:-]` | `lib/constants.ts`, `lib/ingest.ts` |
| Timestamp validation | ISO-8601 **with explicit timezone** (calendar-checked, including leap days and offsets) or integer epoch ms; server assigns missing timestamps; rejects > now + 5 min and < now − retention window | `lib/ingest.ts` (`parseEventTimestamp`, `parseTimestamp`) |
| Prototype pollution | Own keys at event, property and nested-property levels are scanned for `__proto__`, `constructor`, `prototype` **before** zod parsing (JSON.parse creates own `__proto__` keys that zod would otherwise drop), plus the same check inside `assertPropertyKey`; clean objects are rebuilt explicitly | `lib/ingest.ts` |
| Property shape | ≤ 24 top-level keys; scalar values (string ≤ 240 chars, finite number, boolean, null) or one-level nested object (≤ 24 keys, scalars only); arrays rejected; total serialized size ≤ 2,048 bytes; keys must match `^[a-zA-Z0-9_.-]{1,64}$` | `lib/ingest.ts`, `lib/constants.ts` |
| CORS | `Access-Control-Allow-Origin: *`, methods `POST, OPTIONS`, headers `Content-Type`, `Max-Age: 86400`; acceptable because the key is write-only and grants no read access; `OPTIONS` returns `204` | `app/api/ingest/[writeKey]/route.ts`, `tests/ingest-route.test.ts` |
| Rate limiting | In-memory token bucket per project: requests burst 100 / refill 100 per second; events burst 6,000 / refill 100 per second; `429` with `Retry-After`; bucket map capped at 10,000 keys with stale sweeping | `lib/rate-limit.ts`, `tests/rate-limit.test.ts` |
| Prune isolation | Deletes only rows matching `project_id` and `ts < cutoff`, `LIMIT 5000`, never fails an already-stored batch | `lib/prune.ts`, `tests/prune.test.ts` |

## 5. Analytics query safety

| Control | Implementation | Evidence |
| --- | --- | --- |
| No SQL/path string interpolation | All values (project id, from/to dates, event name, property key/value, breakdown key, bucket unit, limits) are bound parameters in Drizzle `sql` templates; `date_trunc($unit, …)` binds the unit as a parameter too | `lib/analytics.ts`, `lib/stream.ts` |
| Input validation | `from`/`to` must be ISO with timezone or epoch ms; `bucket` is an enum; `name` must match the event-name pattern; `propKey`/`breakdownKey` must match `^[a-zA-Z0-9_.-]{1,64}$`; `propKey` and `propValue` must be supplied together; `propValue` ≤ 240 chars | `lib/analytics-config.ts`, `tests/analytics-config.test.ts` |
| Scalar-only JSON access | Filters and breakdowns require `jsonb_typeof(properties -> $key) IN ('string','number','boolean')` so nested objects/nulls are never compared or returned as JSON paths | `lib/analytics.ts`, `tests/analytics-db.test.ts` |
| Query guards | Range clamped to `[now − RETENTION_DAYS, now]`; default 24 h; `from < to` required; bucket auto-resolution picks the finest of minute/hour/day that keeps points ≤ 500 (and explicit higher-resolution preferences are coarsened); top events ≤ 8; breakdown keys ≤ 10; breakdown values ≤ 8; SSE rows ≤ 500; stream slots ≤ 6 per project | `lib/analytics-config.ts`, `lib/constants.ts`, `lib/stream.ts` |
| No unbounded scans | Every query filters by `project_id` + `ts` range (or `id > cursor`) and every indexed path is covered by `events_project_ts_idx`, `events_project_name_ts_idx`, `events_project_ts_anonymous_idx`, `events_project_id_idx`; aggregates use `Promise.all` with fixed query shapes | `lib/db/schema.ts`, `lib/analytics.ts` |

## 6. Live stream (SSE) security

- **Authenticate before streaming:** session cookie is verified and the project resolved before a `ReadableStream` is created; invalid sessions get `401` JSON.
- **Filter validation:** `name`, `propKey`, `propValue` go through the same validated, bound-parameter query builder as analytics.
- **Resource caps:** 6 concurrent streams per project (`acquireStreamSlot` → `429` beyond that); cursor starts at the project's current `MAX(id)`; each tick fetches ≤ 500 rows; tick interval 2 s; heartbeat 15 s.
- **Aggregates only:** payloads contain counts, `byName`, and `latest` `{ name, ts }` — never properties or anonymous ids.
- **Backpressure:** `send()` skips a tick when `desiredSize <= 0` instead of queueing without bound, and the cursor advances only for frames that were enqueued.
- **Disconnect cleanup:** closes on `request.signal` abort and on stream `cancel()`, clears timers and releases the slot exactly once; an internal DB error sends an error frame and closes so the browser falls back to polling.
- **Client fallback:** on `EventSource` error the client closes the source, switches to 3-second polling of `/api/analytics`, and retries SSE after ~15 s. Verified with Playwright by aborting `/api/stream*` in a separate browser context: the pill switches to “Polling 3s”, new events increment the KPI within a poll, and the live pulse is fed from snapshot deltas (0 → 1), with no page errors.

## 7. Browser and HTTP security

| Control | Implementation | Evidence |
| --- | --- | --- |
| CSP | Per-request 128-bit nonce generated in middleware, set on both request and response; `default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. Dev additionally allows `'unsafe-eval'` and `ws:`/`wss:` for HMR | `middleware.ts`, `app/layout.tsx` |
| Other headers | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, `poweredByHeader: false` | `next.config.ts` |
| HSTS | Intentionally not set by the app (it must be set by the TLS-terminating host/proxy) | documented in README |
| No XSS sinks | No `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function` or `document.write` in app, components or lib (grep-verified); all dynamic values (event names, property values, project name) are rendered as React text nodes | grep evidence |
| No SSRF | No user-controlled outbound fetches exist; `APP_URL` must be an `http(s)` URL; `resolveBaseUrl` sanitizes `x-forwarded-host`/`host` with `^[a-z0-9.-]+(?::\d{1,5})?$` and only accepts `http`/`https` from `x-forwarded-proto` | `lib/urls.ts`, `lib/http.ts` |
| API caching | All JSON API responses use `Cache-Control: no-store`; SSE uses `no-cache, no-transform` | `lib/http.ts`, `lib/stream.ts` |

Production response headers observed from the standalone server (`curl -D - http://127.0.0.1:3000/`):

```
HTTP/1.1 200 OK
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
X-Frame-Options: DENY
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
content-security-policy: default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate
```

No `X-Powered-By` header. Playwright's `securitypolicyviolation` listener recorded **zero** CSP violations and zero console/page errors against both dev and production builds.

## 8. Supply chain and packaging

| Control | Implementation |
| --- | --- |
| Dependency audit | `npm audit --omit=dev` → **0 vulnerabilities** (Next 15.5.31, React 19.1.10, pg 8.23.1, drizzle-orm 0.45.4, zod 4.6.7, lucide-react 1.94.0, fontsource packages) |
| Pinned installs | Exact versions in `package.json`, lockfile committed; `overrides.postcss` pins a patched version |
| CI | `.github/workflows/ci.yml`: Node 22, `postgres:17-alpine` service, `npm ci` → lint → typecheck → test → build → audit |
| Container | Multi-stage `Dockerfile` (node:22-alpine), standalone output, non-root `nextjs` user, `HEALTHCHECK` against `/api/health`, `.dockerignore` excludes `.env`, `.git`, tests, docs and build artifacts; secrets are provided at runtime only |
| Container startup | `docker-entrypoint.sh`: `preflight` → `migrate` → `exec node server.js` (fails fast on bad config) |

## 9. Automated verification summary

| Check | Result |
| --- | --- |
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm test` | 9 files, **85/85** tests pass (including real-Postgres analytics, ownership/isolation, prune, stream, ingest route) |
| `npm run build` | pass (also verified with `.env` absent, as in the Docker build context) |
| `npm run audit:prod` | **0 vulnerabilities** |
| Production preflight / boot refusal | missing, placeholder, weak secrets rejected; boot exits 1 without serving |
| Production headers | CSP nonce + all required headers present, no `X-Powered-By` |
| Playwright end-to-end (dev + production standalone) | **34/34** checks pass: chart hover/zoom/reset, event/property filters, breakdown key selector, presets, custom range, send test event (toast, live increment, reconciled total), pause/resume, SSE-abort → polling fallback + pulse, mobile no-overflow, zero CSP violations, zero console/page errors |
| Docker Compose self-host | build, start, healthcheck, migrations, seeding and adopt-link flow verified against the local Docker daemon (run with alternate host ports) |

## 10. Residual risks and notes

These are accepted, documented limitations rather than defects:

1. **Per-instance state.** The ingest rate limiter and SSE slot counter live in process memory. A horizontally scaled deployment must move them to a shared store (or run a single instance). The Postgres pool is capped at 10 connections per instance.
2. **Workspace creation is unthrottled.** `GET /api/session` can provision a new workspace for any visitor without a cookie. For a public deployment, add an edge/proxy rate limit on `/api/session` (or extend the limiter) to prevent workspace-spam resource abuse.
3. **Adopt links are bearer capabilities.** The seed script prints a token that grants dashboard access to the seeded demo workspace; it is local-only and never committed. Treat it like a password if you seed a public instance.
4. **`style-src 'unsafe-inline'`.** Required for React inline `style` attributes used for chart colors/positioning and Next.js's inline style tags. Scripts remain nonce-based with `strict-dynamic`; no user-controlled HTML/CSS is injected.
5. **HSTS is deployment-level.** Set `Strict-Transport-Security` at the TLS-terminating proxy/host.
6. **No CSRF token on session endpoints.** Session-authenticated endpoints are read-only (`GET /api/analytics`, `GET /api/stream`, `GET /api/session`), and the cookie is `SameSite=Lax`. Ingest writes are authorized solely by the write key (intentionally CORS-open) and `/api/adopt` is a GET that only sets a cookie for a valid high-entropy token.
7. **Optimistic live UI.** SSE ticks update visible KPIs/series optimistically and reconcile against server truth 1.4 s later and every 20 s; live deltas are not applied to historical/custom windows that do not end near “now”.
8. **No email/alerting or external telemetry.** The app makes no third-party network requests; fonts are bundled locally via `@fontsource-variable` packages.

## 11. Privacy checklist

- [x] No real names, emails, or identities in code, seeds, configs, or commits
- [x] Seed `anonymousId`s are random and properties are generic
- [x] No IP address or user-agent storage or logging
- [x] PII-like property keys rejected at ingest
- [x] `.env` ignored; `.env.example` contains placeholders only
- [x] Production refuses to boot with missing/placeholder/weak secrets
- [x] Live stream carries aggregates and event names/timestamps only
- [x] Bounded retention with small purge batches
