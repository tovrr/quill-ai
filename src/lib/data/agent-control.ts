import { and, asc, eq, gt, lt, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { agentControls, agentRequests, userApiKeys } from "@/db/schema";
import {
  agentRules,
  REQUEST_WAIT_MS,
  type AgentRisk,
  type AgentRules,
  type AgentsState,
} from "@/lib/agent/control";
import { agentActionsCutoff } from "@/lib/data/agent-actions";

type StoredRequest = typeof agentRequests.$inferSelect;
export type AgentRequestRow = Omit<StoredRequest, "lines"> & { lines: string[]; folder: string | null };

/** The lines and the folder are stored together, in one column. */
function readRow(row: StoredRequest): AgentRequestRow {
  const { folder, lines } = Array.isArray(row.lines) ? { folder: null, lines: row.lines } : row.lines;
  return { ...row, folder, lines };
}

/** The agent's rules. Its row is made at the first check, which is what lists it on the Approvals page. */
export async function getAgentControl(keyId: string) {
  const [control] = await db.select().from(agentControls).where(eq(agentControls.keyId, keyId)).limit(1);
  if (control) return control;
  await db.insert(agentControls).values({ keyId }).onConflictDoNothing();
  return undefined;
}

export async function createAgentRequest(
  { folder, lines, ...request }: Pick<AgentRequestRow, "keyId" | "userId" | "sessionId" | "tool" | "risks" | "lines" | "folder">,
): Promise<string> {
  const createdAt = new Date();
  const [row] = await db
    .insert(agentRequests)
    .values({ ...request, lines: folder ? { folder, lines } : lines, status: "pending", createdAt, expiresAt: new Date(createdAt.getTime() + REQUEST_WAIT_MS) })
    .returning({ id: agentRequests.id });
  return row.id;
}

/** A request of this agent, with whether the agent was stopped meanwhile. */
export async function readAgentRequest(id: string, keyId: string) {
  const [row] = await db
    .select({ request: agentRequests, stoppedAt: agentControls.stoppedAt })
    .from(agentRequests)
    .leftJoin(agentControls, eq(agentControls.keyId, agentRequests.keyId))
    .where(and(eq(agentRequests.id, id), eq(agentRequests.keyId, keyId)))
    .limit(1);
  return row ? { ...readRow(row.request), stopped: row.stoppedAt !== null } : null;
}

/** Closes a request nobody answered in time. False when it was closed already. */
export async function expireAgentRequest(id: string): Promise<boolean> {
  const closed = await db
    .update(agentRequests)
    .set({ status: "expired" })
    .where(and(eq(agentRequests.id, id), eq(agentRequests.status, "pending"), lte(agentRequests.expiresAt, new Date())))
    .returning({ id: agentRequests.id });
  return closed.length > 0;
}

/** Saves its owner's answer. Null when the request is not theirs, is answered already or is too old. */
export async function answerAgentRequest(id: string, userId: string, approved: boolean): Promise<AgentRequestRow | null> {
  const [row] = await db
    .update(agentRequests)
    .set({ status: approved ? "approved" : "denied" })
    .where(
      and(
        eq(agentRequests.id, id),
        eq(agentRequests.userId, userId),
        eq(agentRequests.status, "pending"),
        gt(agentRequests.expiresAt, new Date()),
      ),
    )
    .returning();
  return row ? readRow(row) : null;
}

/** True while an action of this agent waits for its owner. */
export async function hasWaitingRequest(keyId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: agentRequests.id })
    .from(agentRequests)
    .where(
      and(
        eq(agentRequests.keyId, keyId),
        eq(agentRequests.userId, userId),
        eq(agentRequests.status, "pending"),
        gt(agentRequests.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The agents that check with Nirlo, and what waits for their owner. */
export async function listAgentsState(userId: string): Promise<Omit<AgentsState, "canControl">> {
  const [agents, requests] = await Promise.all([
    db
      .select({ key: userApiKeys, control: agentControls })
      .from(agentControls)
      .innerJoin(userApiKeys, eq(userApiKeys.id, agentControls.keyId))
      .where(eq(userApiKeys.userId, userId))
      // Postgres puts the empty dates first otherwise: an agent never used would come before the active ones.
      .orderBy(sql`${userApiKeys.lastUsedAt} desc nulls last`),
    db
      .select({ request: agentRequests, agentName: userApiKeys.label })
      .from(agentRequests)
      .innerJoin(userApiKeys, eq(userApiKeys.id, agentRequests.keyId))
      .where(
        and(eq(agentRequests.userId, userId), eq(agentRequests.status, "pending"), gt(agentRequests.expiresAt, new Date())),
      )
      .orderBy(asc(agentRequests.createdAt)),
  ]);
  return {
    agents: agents.map(({ key, control }) => ({
      id: key.id,
      name: key.label,
      lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
      stopped: control.stoppedAt !== null,
      rules: agentRules(control.rules),
    })),
    requests: requests.map(({ request, agentName }) => ({
      id: request.id,
      agentId: request.keyId,
      agentName,
      tool: request.tool,
      risks: request.risks as AgentRisk[],
      lines: readRow(request).lines,
      folder: readRow(request).folder,
      expiresAt: request.expiresAt.toISOString(),
    })),
  };
}

/** Stops, resumes or changes the rules of an agent. False when it is not the user's. */
export async function updateAgentControl(
  keyId: string,
  userId: string,
  change: { stopped?: boolean; rules?: AgentRules },
): Promise<boolean> {
  const [key] = await db
    .select({ id: userApiKeys.id })
    .from(userApiKeys)
    .where(and(eq(userApiKeys.id, keyId), eq(userApiKeys.userId, userId)))
    .limit(1);
  if (!key) return false;

  const updated = await db
    .update(agentControls)
    .set({
      ...(change.stopped !== undefined && { stoppedAt: change.stopped ? new Date() : null }),
      ...(change.rules && { rules: change.rules }),
    })
    .where(eq(agentControls.keyId, keyId))
    .returning({ keyId: agentControls.keyId });
  if (updated.length === 0) return false;

  // What waited when the agent was stopped must not run once it is resumed.
  if (change.stopped) {
    await db
      .update(agentRequests)
      .set({ status: "denied" })
      .where(and(eq(agentRequests.keyId, keyId), eq(agentRequests.status, "pending")));
  }
  return true;
}

/** Deletes the requests older than the activity log keeps its actions. Null when it failed. Never throws. */
export async function purgeOldAgentRequests(now: Date = new Date()): Promise<number | null> {
  try {
    const deleted = await db
      .delete(agentRequests)
      .where(lt(agentRequests.createdAt, agentActionsCutoff(now)))
      .returning({ id: agentRequests.id });
    return deleted.length;
  } catch (error) {
    console.warn(JSON.stringify({ event: "agent_request.purge_failed", error: error instanceof Error ? error.name : "unknown" }));
    return null;
  }
}
