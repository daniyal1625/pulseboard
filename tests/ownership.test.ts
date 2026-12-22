import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resolveAnalyticsQuery } from "@/lib/analytics-config";
import { runAnalyticsQuery } from "@/lib/analytics";
import { getDb } from "@/lib/db";
import { projects, workspaces } from "@/lib/db/schema";
import { validateIngestPayload } from "@/lib/ingest";
import { insertEvents } from "@/lib/prune";
import {
  deriveWriteKey,
  findOwnedProject,
  findProjectByWriteKey,
  getProjectByOwnerToken,
  hashToken,
  hashWriteKey,
  newOwnerToken,
  provisionWorkspace,
} from "@/lib/projects";
import { createTestProject, type TestProject } from "./helpers";

let alpha: TestProject;
let beta: TestProject;

beforeAll(async () => {
  alpha = await createTestProject();
  beta = await createTestProject();

  const now = new Date();
  const alphaEvent = validateIngestPayload(
    { name: "alpha_event", anonymousId: "visitor-alpha-1", properties: { page: "/alpha" } },
    { now, retentionDays: 30 },
  );
  const betaEvent = validateIngestPayload(
    { name: "beta_event", anonymousId: "visitor-beta-1", properties: { page: "/beta" } },
    { now, retentionDays: 30 },
  );
  await insertEvents(alpha.projectId, alphaEvent);
  await insertEvents(beta.projectId, betaEvent);
});

afterAll(async () => {
  await alpha.cleanup();
  await beta.cleanup();
});

describe("workspace provisioning and credential storage", () => {
  it("stores only SHA-256 hashes of the owner token and write key", async () => {
    const ownerToken = newOwnerToken();
    const created = await provisionWorkspace(ownerToken);
    try {
      const db = getDb();
      const [workspace] = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, created.workspaceId));
      const [project] = await db.select().from(projects).where(eq(projects.id, created.projectId));

      expect(workspace.ownerTokenHash).toBe(hashToken(ownerToken));
      expect(workspace.ownerTokenHash).not.toBe(ownerToken);
      expect(workspace.ownerTokenHash).toHaveLength(64);
      expect(JSON.stringify(workspace)).not.toContain(ownerToken);

      expect(created.writeKey).toBe(deriveWriteKey(ownerToken));
      expect(project.writeKeyHash).toBe(hashWriteKey(created.writeKey));
      expect(project.writeKeyHash).not.toBe(created.writeKey);
      expect(project.writeKeyHash).toHaveLength(64);
      expect(JSON.stringify(project)).not.toContain(created.writeKey);
    } finally {
      await getDb().delete(workspaces).where(eq(workspaces.id, created.workspaceId));
    }
  });

  it("resolves projects only from the matching credential", async () => {
    expect(await getProjectByOwnerToken(alpha.ownerToken)).toMatchObject({ projectId: alpha.projectId });
    expect(await getProjectByOwnerToken(beta.ownerToken)).toMatchObject({ projectId: beta.projectId });
    expect(await getProjectByOwnerToken(newOwnerToken())).toBeNull();
    expect(await getProjectByOwnerToken(alpha.writeKey)).toBeNull();

    expect(await findProjectByWriteKey(alpha.writeKey)).toMatchObject({ projectId: alpha.projectId });
    expect(await findProjectByWriteKey(beta.writeKey)).toMatchObject({ projectId: beta.projectId });
    expect(await findProjectByWriteKey(deriveWriteKey(newOwnerToken()))).toBeNull();
    expect(await findProjectByWriteKey(alpha.ownerToken)).toBeNull();
    expect(await findProjectByWriteKey("not-a-write-key")).toBeNull();
  });

  it("does not let one workspace address another workspace's project by id", async () => {
    expect(await findOwnedProject(alpha.workspaceId, alpha.projectId)).toMatchObject({
      projectId: alpha.projectId,
    });
    expect(await findOwnedProject(alpha.workspaceId, beta.projectId)).toBeNull();
    expect(await findOwnedProject(beta.workspaceId, alpha.projectId)).toBeNull();
  });
});

describe("cross-project analytics scoping", () => {
  it("isolates events written with separate write keys", async () => {
    const now = new Date();
    const fromIso = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
    const toIso = now.toISOString();
    const query = resolveAnalyticsQuery({ from: fromIso, to: toIso }, { now, retentionDays: 30 });

    const resolvedAlpha = await findProjectByWriteKey(alpha.writeKey);
    const resolvedBeta = await findProjectByWriteKey(beta.writeKey);
    expect(resolvedAlpha?.projectId).toBe(alpha.projectId);
    expect(resolvedBeta?.projectId).toBe(beta.projectId);

    const alphaData = await runAnalyticsQuery(
      resolvedAlpha!.projectId,
      resolvedAlpha!.projectName,
      query,
      now,
    );
    const betaData = await runAnalyticsQuery(
      resolvedBeta!.projectId,
      resolvedBeta!.projectName,
      query,
      now,
    );

    expect(alphaData.kpis.totalEvents).toBe(1);
    expect(alphaData.kpis.uniqueVisitors).toBe(1);
    expect(alphaData.topEvents.map((event) => event.name)).toEqual(["alpha_event"]);
    expect(alphaData.breakdown.values).toEqual([{ value: "/alpha", events: 1, visitors: 1 }]);

    expect(betaData.kpis.totalEvents).toBe(1);
    expect(betaData.topEvents.map((event) => event.name)).toEqual(["beta_event"]);
    expect(betaData.breakdown.values).toEqual([{ value: "/beta", events: 1, visitors: 1 }]);

    // Filtering by the other project's event name cannot surface foreign rows.
    const leaked = await runAnalyticsQuery(
      alpha.projectId,
      alpha.projectName,
      resolveAnalyticsQuery(
        { from: fromIso, to: toIso, name: "beta_event" },
        { now, retentionDays: 30 },
      ),
      now,
    );
    expect(leaked.kpis.totalEvents).toBe(0);
  });
});
