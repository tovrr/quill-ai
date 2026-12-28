import { createHash } from "node:crypto";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { BetterAuthOptions } from "better-auth";
import { checkRateLimit, checkRateLimitInMemory } from "@/lib/observability/rate-limit";

/**
 * The limits of Better Auth, counted in one place for all the server instances: its own counter
 * lives in the memory of each.
 */

type Limit = { key: string; max: number; windowMs: number };

/** Up to this many requests per window, a rule guards a password or an e-mail and is counted for all instances. */
const STRICT_MAX = 20;

/** When the shared counter cannot answer, a sleeping database for example, this instance counts alone: nobody is locked out. */
async function count(limit: Limit) {
  const shared = await checkRateLimit(limit);
  return shared.unavailable ? checkRateLimitInMemory(limit) : shared;
}

type Storage = NonNullable<NonNullable<BetterAuthOptions["rateLimit"]>["customStorage"]>;

const consume: Storage["consume"] = async (key, { window, max }) => {
  const limit = { key: `auth:${key}`, max, windowMs: window * 1000 };
  // Reading the session is not worth a write in the database.
  const { allowed, retryAfterSeconds } = max > STRICT_MAX ? checkRateLimitInMemory(limit) : await count(limit);
  return { allowed, retryAfter: allowed ? null : retryAfterSeconds };
};

const SIGN_IN = "/sign-in/email";
const SIGN_UP = "/sign-up/email";

export const signInRateLimit = {
  customStorage: { consume },
  // By address of the network.
  customRules: {
    [SIGN_IN]: { window: 15 * 60, max: STRICT_MAX },
    // New accounts in a day: enough for a family or a small office behind one address.
    [SIGN_UP]: { window: 24 * 60 * 60, max: 10 },
  },
} satisfies BetterAuthOptions["rateLimit"];

/** Password sign-ins of one account, from all networks together. Google and GitHub still work past it. */
export const ACCOUNT_SIGN_INS = { max: 30, windowMs: 15 * 60 * 1000 };

/** Part of the `before` hook of src/lib/auth/server.ts. */
export async function limitAccountSignIns({ path, body }: { path?: string; body?: { email?: unknown } }): Promise<void> {
  if (path !== SIGN_IN || typeof body?.email !== "string") return;
  // The address itself is not written in the counters.
  const account = createHash("sha256").update(body.email.trim().toLowerCase()).digest("hex");
  const { allowed } = await count({ key: `auth:account:${account}`, ...ACCOUNT_SIGN_INS });
  if (!allowed) throw new APIError("TOO_MANY_REQUESTS", { message: "Too many requests. Please try again later." });
}

export const beforeAuthRequest = (next: (ctx: never) => Promise<unknown>) =>
  createAuthMiddleware(async (ctx) => {
    await limitAccountSignIns(ctx);
    await next(ctx as never);
  });
