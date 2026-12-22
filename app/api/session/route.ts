import { NextResponse, type NextRequest } from "next/server";

import {
  MAX_BATCH_EVENTS,
  MAX_BODY_BYTES,
  MAX_BUCKETS,
} from "@/lib/constants";
import { getRetentionDays } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/http";
import { getOrCreateSession } from "@/lib/session";
import type { SessionResponse } from "@/lib/types";
import { ingestPath, resolveBaseUrl } from "@/lib/urls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Returns the caller's demo project, provisioning a workspace on first visit. */
export async function GET(request: NextRequest) {
  try {
    const { project, writeKey } = await getOrCreateSession();
    const baseUrl = resolveBaseUrl(request);
    const body: SessionResponse = {
      project: { id: project.projectId, name: project.projectName },
      writeKey,
      ingestUrl: `${baseUrl}${ingestPath(writeKey)}`,
      limits: {
        retentionDays: getRetentionDays(),
        maxBatchEvents: MAX_BATCH_EVENTS,
        maxBodyBytes: MAX_BODY_BYTES,
        maxBuckets: MAX_BUCKETS,
      },
    };
    return jsonOk(body);
  } catch (error) {
    console.error(
      "Session initialization failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return jsonError(500, "server_error", "Could not initialize a workspace. Is Postgres running and migrated?");
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}
