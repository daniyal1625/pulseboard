import type { NextRequest } from "next/server";

import {
  AnalyticsQueryError,
  resolveAnalyticsQuery,
  searchParamsToObject,
} from "@/lib/analytics-config";
import { runAnalyticsQuery } from "@/lib/analytics";
import { getRetentionDays } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/http";
import { getSessionProject } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const project = await getSessionProject();
  if (!project) {
    return jsonError(401, "unauthorized", "Open the dashboard first to start an anonymous session.");
  }

  let query;
  try {
    query = resolveAnalyticsQuery(searchParamsToObject(request.nextUrl.searchParams), {
      retentionDays: getRetentionDays(),
    });
  } catch (error) {
    if (error instanceof AnalyticsQueryError) {
      return jsonError(400, "invalid_query", error.message);
    }
    throw error;
  }

  try {
    const data = await runAnalyticsQuery(project.projectId, project.projectName, query);
    return jsonOk(data);
  } catch (error) {
    console.error(
      "Analytics query failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return jsonError(500, "server_error", "Could not load analytics.");
  }
}
