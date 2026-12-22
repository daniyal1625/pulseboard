import { NextResponse, type NextRequest } from "next/server";

import {
  STREAM_BATCH_LIMIT,
  STREAM_HEARTBEAT_MS,
  STREAM_RETRY_MS,
  STREAM_TICK_MS,
} from "@/lib/constants";
import { jsonError } from "@/lib/http";
import { getSessionProject } from "@/lib/session";
import {
  SSE_HEADERS,
  acquireStreamSlot,
  fetchEventsAfter,
  formatSseData,
  formatSseRetry,
  getLatestEventId,
  parseStreamFilters,
  summarizeTick,
} from "@/lib/stream";
import type { StreamFilters } from "@/lib/stream";
import type { StreamHeartbeatMessage, StreamReadyMessage } from "@/lib/types";
import { AnalyticsQueryError } from "@/lib/analytics-config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const project = await getSessionProject();
  if (!project) {
    return jsonError(401, "unauthorized", "Open the dashboard first to start an anonymous session.");
  }

  let filters: StreamFilters;
  try {
    filters = parseStreamFilters(request.nextUrl.searchParams);
  } catch (error) {
    if (error instanceof AnalyticsQueryError) {
      return jsonError(400, "invalid_query", error.message);
    }
    throw error;
  }

  const releaseSlot = acquireStreamSlot(project.projectId);
  if (!releaseSlot) {
    return NextResponse.json(
      { error: { code: "rate_limited", message: "Too many live connections for this workspace." } },
      { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "10" } },
    );
  }

  let cursor: number;
  try {
    cursor = await getLatestEventId(project.projectId);
  } catch (error) {
    releaseSlot();
    console.error(
      "Stream initialization failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return jsonError(500, "server_error", "Could not open the live stream.");
  }

  const projectId = project.projectId;
  const encoder = new TextEncoder();
  let closeStream: () => void = () => undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let tickTimer: ReturnType<typeof setInterval> | null = null;
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
      let inFlight = false;

      const close = () => {
        if (closed) return;
        closed = true;
        if (tickTimer) clearInterval(tickTimer);
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        tickTimer = null;
        heartbeatTimer = null;
        request.signal.removeEventListener("abort", close);
        releaseSlot();
        try {
          controller.close();
        } catch {
          // already closed or cancelled by the consumer
        }
      };
      closeStream = close;

      const send = (chunk: string): boolean => {
        if (closed) return false;
        // Skip rather than queue without bound when the client stops reading.
        if (controller.desiredSize !== null && controller.desiredSize <= 0) return false;
        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          close();
          return false;
        }
      };

      request.signal.addEventListener("abort", close, { once: true });

      send(formatSseRetry(STREAM_RETRY_MS));
      const ready: StreamReadyMessage = {
        type: "ready",
        at: new Date().toISOString(),
        projectId,
        intervalMs: STREAM_TICK_MS,
        retryMs: STREAM_RETRY_MS,
      };
      send(formatSseData(ready));

      const tick = async () => {
        if (closed || inFlight) return;
        inFlight = true;
        try {
          const rows = await fetchEventsAfter(projectId, cursor, filters, STREAM_BATCH_LIMIT);
          if (closed) return;
          const payload = summarizeTick(rows, Date.now());
          const delivered = send(formatSseData(payload));
          if (delivered && rows.length > 0) cursor = rows[rows.length - 1].id;
        } catch {
          // Signal a transient failure and end the stream; the browser switches to polling.
          send(formatSseData({ type: "error", at: new Date().toISOString() }));
          close();
        } finally {
          inFlight = false;
        }
      };

      tickTimer = setInterval(() => {
        void tick();
      }, STREAM_TICK_MS);

      heartbeatTimer = setInterval(() => {
        const heartbeat: StreamHeartbeatMessage = { type: "heartbeat", at: new Date().toISOString() };
        send(formatSseData(heartbeat));
      }, STREAM_HEARTBEAT_MS);

      void tick();
    },
    cancel() {
      closeStream();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
