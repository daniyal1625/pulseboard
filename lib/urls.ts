import { sanitizeHostHeader } from "@/lib/http";
import { getServerEnv } from "@/lib/env";

export function resolveBaseUrl(request: Request): string {
  const configured = getServerEnv().appUrl;
  if (configured) return configured;

  const headers = request.headers;
  const host = sanitizeHostHeader(headers.get("x-forwarded-host") ?? headers.get("host"));
  const forwardedProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const protocol = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : "http";

  if (host) return `${protocol}://${host}`;

  try {
    const origin = new URL(request.url).origin;
    if (/^https?:\/\//i.test(origin)) return origin;
  } catch {
    // fall through to the localhost default
  }
  return "http://localhost:3000";
}

export function ingestPath(writeKey: string): string {
  return `/api/ingest/${writeKey}`;
}
