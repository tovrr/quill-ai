import { createHash } from "crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { userApiKeys } from "@/db/schema";

/** "Last used" is shown to the minute at best: an agent that works all day does not write it at each action. */
const LAST_USED_STEP_MS = 5 * 60 * 1000;

/** The agent key of the request's `Authorization: Bearer <agent key>`, or null. */
export async function findAgentKey(request: Request): Promise<{ id: string; userId: string } | null> {
  const header = request.headers.get("authorization") ?? "";
  const key = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!key) return null;

  const found = await db.query.userApiKeys.findFirst({
    where: eq(userApiKeys.keyHash, createHash("sha256").update(key).digest("hex")),
  });
  if (!found) return null;

  if (!found.lastUsedAt || Date.now() - found.lastUsedAt.getTime() > LAST_USED_STEP_MS) {
    await db
      .update(userApiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(userApiKeys.id, found.id))
      .catch(() => {});
  }
  return { id: found.id, userId: found.userId };
}

/** The user the request's agent key belongs to, or null. */
export async function userIdFromAgentKey(request: Request): Promise<string | null> {
  return (await findAgentKey(request))?.userId ?? null;
}
