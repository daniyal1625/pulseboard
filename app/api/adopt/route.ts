import { NextResponse, type NextRequest } from "next/server";

import { SESSION_COOKIE } from "@/lib/constants";
import {
  getProjectByOwnerToken,
  isValidAdoptTokenFormat,
  signSessionToken,
} from "@/lib/projects";
import { sessionCookieOptions } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Magic link printed by `npm run db:seed` so a local demo workspace with
 * generated events can be adopted before any anonymous workspace is created.
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  if (!isValidAdoptTokenFormat(token)) {
    return new NextResponse("Invalid adopt link.", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const project = await getProjectByOwnerToken(token).catch(() => null);
  if (!project) {
    return new NextResponse("Adopt link not found. Run `npm run db:seed` again to create a demo workspace.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  // Relative Location keeps the redirect on the browser-visible origin even
  // when the server binds to 0.0.0.0 / a different internal port (e.g. Docker).
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      Location: "/",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  response.cookies.set(SESSION_COOKIE, signSessionToken(token), sessionCookieOptions());
  return response;
}
