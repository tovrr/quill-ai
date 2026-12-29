import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteApiKeysOfUser, deleteVerificationsOfUser, markEmailVerified } from "@/lib/data/db-helpers";
import { reportServerError } from "@/lib/observability/error-reporting";

const report = (error: unknown) => reportServerError({ source: "api", route: "/api/auth/reset-password", error });

/** The agent keys and the other email requests of an account end with its old password. */
async function endOldAccess(userId: string, keptRequestId?: string): Promise<void> {
  await Promise.all([deleteApiKeysOfUser(userId), deleteVerificationsOfUser(userId, keptRequestId)]);
}

/**
 * Runs before Better Auth uses the link: the database driver has no transaction to join the two, so
 * a failure here must leave the password and the link as they were, for the person to try again.
 * A request that Better Auth is going to refuse deletes nothing.
 */
export const beforePasswordReset = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/reset-password") return;
  const token: unknown = ctx.body?.token || ctx.query?.token;
  const password: unknown = ctx.body?.newPassword;
  if (typeof token !== "string" || typeof password !== "string") return;
  const { minPasswordLength, maxPasswordLength } = ctx.context.password.config;
  if (password.length < minPasswordLength || password.length > maxPasswordLength) return;
  try {
    const request = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`);
    if (!request || request.expiresAt < new Date()) return;
    await endOldAccess(request.value, request.id);
  } catch (error) {
    await report(error);
    // Without a text: the form shows its own.
    throw new APIError("INTERNAL_SERVER_ERROR");
  }
});

/**
 * Once more when the old sessions are closed, for what one of them made in between. The link came by
 * email, so the address is confirmed too.
 */
export async function afterPasswordReset({ user }: { user: { id: string } }): Promise<void> {
  await Promise.all([endOldAccess(user.id).catch(report), markEmailVerified(user.id).catch(report)]);
}
