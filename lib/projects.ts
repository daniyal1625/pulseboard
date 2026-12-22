import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { projects, workspaces } from "@/lib/db/schema";
import { getServerEnv } from "@/lib/env";

export const DEMO_PROJECT_NAME = "Demo project";
const WRITE_KEY_CONTEXT = "pulseboard:write-key:v1";

export type SessionProject = {
  workspaceId: string;
  projectId: string;
  projectName: string;
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newOwnerToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * The write key is derived from the owner token instead of being stored in
 * plaintext. Only its SHA-256 hash lives in Postgres, while an authenticated
 * dashboard can recompute it from the owner token in its HttpOnly cookie.
 */
export function deriveWriteKey(ownerToken: string): string {
  return createHmac("sha256", ownerToken).update(WRITE_KEY_CONTEXT).digest("base64url");
}

export function hashWriteKey(writeKey: string): string {
  return hashToken(writeKey);
}

export function signSessionToken(token: string, secret?: string): string {
  const signingSecret = secret ?? getServerEnv().sessionSecret;
  const mac = createHmac("sha256", signingSecret).update(token).digest("base64url");
  return `${token}.${mac}`;
}

export function verifySessionToken(value: string | undefined | null, secret?: string): string | null {
  if (!value || value.length > 256) return null;
  const idx = value.lastIndexOf(".");
  if (idx <= 0 || idx >= value.length - 1) return null;
  const token = value.slice(0, idx);
  const mac = value.slice(idx + 1);
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;

  const signingSecret = secret ?? getServerEnv().sessionSecret;
  const expected = createHmac("sha256", signingSecret).update(token).digest("base64url");
  const providedBuf = Buffer.from(mac);
  const expectedBuf = Buffer.from(expected);
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }
  return token;
}

export function isValidWriteKeyFormat(value: string): boolean {
  return /^[A-Za-z0-9_-]{32,64}$/.test(value);
}

export function isValidAdoptTokenFormat(value: string): boolean {
  return /^[A-Za-z0-9_-]{40,64}$/.test(value);
}

export async function getProjectByOwnerToken(ownerToken: string): Promise<SessionProject | null> {
  const db = getDb();
  const rows = await db
    .select({
      workspaceId: workspaces.id,
      projectId: projects.id,
      projectName: projects.name,
    })
    .from(workspaces)
    .innerJoin(projects, eq(projects.workspaceId, workspaces.id))
    .where(eq(workspaces.ownerTokenHash, hashToken(ownerToken)))
    .limit(1);
  return rows[0] ?? null;
}

export async function provisionWorkspace(
  ownerToken: string,
): Promise<SessionProject & { writeKey: string }> {
  const db = getDb();
  const writeKey = deriveWriteKey(ownerToken);
  const created = await db.transaction(async (tx) => {
    const [workspace] = await tx
      .insert(workspaces)
      .values({ ownerTokenHash: hashToken(ownerToken) })
      .returning({ id: workspaces.id });
    const [project] = await tx
      .insert(projects)
      .values({
        workspaceId: workspace.id,
        name: DEMO_PROJECT_NAME,
        writeKeyHash: hashWriteKey(writeKey),
      })
      .returning({ id: projects.id, name: projects.name });
    return {
      workspaceId: workspace.id,
      projectId: project.id,
      projectName: project.name,
    };
  });
  return { ...created, writeKey };
}

export async function getOrCreateProjectForToken(
  ownerToken: string,
): Promise<{ project: SessionProject; created: boolean; writeKey: string }> {
  const existing = await getProjectByOwnerToken(ownerToken);
  if (existing) {
    return { project: existing, created: false, writeKey: deriveWriteKey(ownerToken) };
  }
  const created = await provisionWorkspace(ownerToken);
  return {
    project: {
      workspaceId: created.workspaceId,
      projectId: created.projectId,
      projectName: created.projectName,
    },
    created: true,
    writeKey: created.writeKey,
  };
}

/** Ingest resolves the project exclusively from the unguessable write key. */
export async function findProjectByWriteKey(
  writeKey: string,
): Promise<{ projectId: string; projectName: string; workspaceId: string } | null> {
  if (!isValidWriteKeyFormat(writeKey)) return null;
  const db = getDb();
  const rows = await db
    .select({
      projectId: projects.id,
      projectName: projects.name,
      workspaceId: projects.workspaceId,
    })
    .from(projects)
    .where(eq(projects.writeKeyHash, hashWriteKey(writeKey)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findOwnedProject(
  workspaceId: string,
  projectId: string,
): Promise<SessionProject | null> {
  const db = getDb();
  const rows = await db
    .select({
      workspaceId: projects.workspaceId,
      projectId: projects.id,
      projectName: projects.name,
    })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)))
    .limit(1);
  return rows[0] ?? null;
}
