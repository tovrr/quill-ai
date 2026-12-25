import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";

/**
 * Approving the actions of an outside agent, its rules and its stop are part of Pro and of the
 * trial. The activity log is not. Throws when the plan cannot be read.
 */
export async function canControlAgents(userId: string): Promise<boolean> {
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const { canUsePaidModes, source } = await resolveUserEntitlements({ userId, email: user?.email ?? undefined });
  // Not paid, and not from the database: the plan could not be read.
  if (!canUsePaidModes && source === "env") throw new Error("The plan could not be read");
  return canUsePaidModes;
}
