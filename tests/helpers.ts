import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { events, workspaces, type NewEventRow } from "@/lib/db/schema";
import {
  newOwnerToken,
  provisionWorkspace,
  type SessionProject,
} from "@/lib/projects";

export type TestProject = SessionProject & {
  ownerToken: string;
  writeKey: string;
  cleanup: () => Promise<void>;
};

export async function createTestProject(): Promise<TestProject> {
  const ownerToken = newOwnerToken();
  const created = await provisionWorkspace(ownerToken);
  return {
    workspaceId: created.workspaceId,
    projectId: created.projectId,
    projectName: created.projectName,
    ownerToken,
    writeKey: created.writeKey,
    cleanup: async () => {
      await getDb().delete(workspaces).where(eq(workspaces.id, created.workspaceId));
    },
  };
}

export async function insertRawEvents(
  projectId: string,
  rows: Array<{
    name: string;
    anonymousId: string;
    ts: Date;
    properties?: Record<string, unknown>;
    receivedAt?: Date;
  }>,
): Promise<void> {
  if (rows.length === 0) return;
  const values: NewEventRow[] = rows.map((row) => ({
    projectId,
    name: row.name,
    anonymousId: row.anonymousId,
    ts: row.ts,
    receivedAt: row.receivedAt ?? row.ts,
    properties: row.properties ?? {},
  }));
  await getDb().insert(events).values(values);
}
