import { NextResponse } from "next/server";

export type ErrorCode =
  | "bad_request"
  | "invalid_json"
  | "invalid_event"
  | "invalid_query"
  | "invalid_write_key"
  | "payload_too_large"
  | "rate_limited"
  | "unauthorized"
  | "not_found"
  | "method_not_allowed"
  | "server_error";

const NO_STORE = { "Cache-Control": "no-store" };

export function jsonError(
  status: number,
  code: ErrorCode,
  message: string,
  extra?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json({ error: { code, message, ...extra } }, { status, headers: NO_STORE });
}

export function jsonOk<T>(body: T, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export class BodyTooLargeError extends Error {
  constructor() {
    super("Request body exceeds the size limit.");
    this.name = "BodyTooLargeError";
  }
}

export async function readBodyWithLimit(request: Request, maxBytes: number): Promise<string> {
  const declared = request.headers.get("content-length");
  if (declared) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > maxBytes) throw new BodyTooLargeError();
  }

  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

export function sanitizeHostHeader(host: string | null): string | null {
  if (!host) return null;
  const value = host.trim().toLowerCase();
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(value) || value.length > 255) return null;
  return value;
}
