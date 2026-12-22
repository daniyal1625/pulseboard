import { NextResponse } from "next/server";

import { getRetentionDays } from "@/lib/env";
import { BodyTooLargeError, readBodyWithLimit, type ErrorCode } from "@/lib/http";
import { IngestValidationError, validateIngestPayload } from "@/lib/ingest";
import { insertEvents, pruneOldEvents, retentionCutoff } from "@/lib/prune";
import { findProjectByWriteKey, isValidWriteKeyFormat } from "@/lib/projects";
import { getIngestRateLimiter } from "@/lib/rate-limit";
import { MAX_BODY_BYTES } from "@/lib/constants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
};

type RouteContext = { params: Promise<{ writeKey: string }> };

function json(
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { ...CORS_HEADERS, ...extraHeaders },
  });
}

function fail(status: number, code: ErrorCode, message: string, extraHeaders: Record<string, string> = {}) {
  return json(status, { error: { code, message } }, extraHeaders);
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request, context: RouteContext) {
  let writeKey: string;
  try {
    writeKey = (await context.params).writeKey;
  } catch {
    return fail(400, "invalid_write_key", "Invalid write key.");
  }

  if (!isValidWriteKeyFormat(writeKey)) {
    return fail(401, "invalid_write_key", "Invalid write key.");
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return fail(413, "payload_too_large", `Request body must be at most ${MAX_BODY_BYTES} bytes.`);
  }

  try {
    const project = await findProjectByWriteKey(writeKey);
    if (!project) {
      return fail(401, "invalid_write_key", "Invalid write key.");
    }

    const limiter = getIngestRateLimiter();
    const requestBudget = limiter.consume(project.projectId, { requests: 1 });
    if (!requestBudget.allowed) {
      return fail(429, "rate_limited", "Too many requests for this write key. Slow down.", {
        "Retry-After": String(requestBudget.retryAfterSeconds),
      });
    }

    let rawBody: string;
    try {
      rawBody = await readBodyWithLimit(request, MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        return fail(413, "payload_too_large", `Request body must be at most ${MAX_BODY_BYTES} bytes.`);
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return fail(400, "invalid_json", "Request body must be valid JSON.");
    }

    const now = new Date();
    const retentionDays = getRetentionDays();
    let incoming;
    try {
      incoming = validateIngestPayload(parsedJson, { now, retentionDays });
    } catch (error) {
      if (error instanceof IngestValidationError) {
        return fail(400, "invalid_event", error.message);
      }
      throw error;
    }

    const eventBudget = limiter.consume(project.projectId, { events: incoming.length });
    if (!eventBudget.allowed) {
      return fail(429, "rate_limited", "Event rate limit exceeded for this write key. Slow down.", {
        "Retry-After": String(eventBudget.retryAfterSeconds),
      });
    }

    await insertEvents(project.projectId, incoming);

    // Bounded, index-backed cleanup. A prune failure must not reject events that
    // were already stored, so it is best-effort and capped per request.
    try {
      await pruneOldEvents(project.projectId, retentionCutoff(now, retentionDays));
    } catch {
      // next ingest will try again
    }

    return json(202, { accepted: incoming.length });
  } catch {
    // Never log request bodies, headers, IPs or write keys from the ingest path.
    console.error("Ingest failed: unexpected server error");
    return fail(500, "server_error", "Could not store events right now.");
  }
}
