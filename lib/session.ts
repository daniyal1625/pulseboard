import { cookies } from "next/headers";

import { COOKIE_MAX_AGE_SECONDS, SESSION_COOKIE } from "@/lib/constants";
import { isProduction } from "@/lib/env";
import {
  getOrCreateProjectForToken,
  getProjectByOwnerToken,
  newOwnerToken,
  signSessionToken,
  verifySessionToken,
  type SessionProject,
} from "@/lib/projects";

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isProduction(),
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  };
}

export async function getSessionProject(): Promise<SessionProject | null> {
  const store = await cookies();
  const ownerToken = verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!ownerToken) return null;
  return getProjectByOwnerToken(ownerToken);
}

export async function getOrCreateSession(): Promise<{
  project: SessionProject;
  writeKey: string;
  created: boolean;
}> {
  const store = await cookies();
  const ownerToken = verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (ownerToken) {
    const existing = await getProjectByOwnerToken(ownerToken);
    if (existing) {
      const result = await getOrCreateProjectForToken(ownerToken);
      return { project: existing, writeKey: result.writeKey, created: false };
    }
  }

  const token = newOwnerToken();
  const result = await getOrCreateProjectForToken(token);
  store.set(SESSION_COOKIE, signSessionToken(token), sessionCookieOptions());
  return { project: result.project, writeKey: result.writeKey, created: true };
}

export async function setSessionForOwnerToken(ownerToken: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, signSessionToken(ownerToken), sessionCookieOptions());
}
