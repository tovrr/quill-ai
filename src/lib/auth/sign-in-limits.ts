import { createHash } from "node:crypto";
import { APIError, createAuthMiddleware, getIP } from "better-auth/api";
import type { BetterAuthOptions } from "better-auth";
import { checkRateLimit, checkRateLimitInMemory, releaseRateLimit } from "@/lib/observability/rate-limit";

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
const HOUR = 60 * 60;

export const signInRateLimit = {
  customStorage: { consume },
  // Every try, by address of the network.
  customRules: {
    [SIGN_IN]: { window: 15 * 60, max: STRICT_MAX },
    [SIGN_UP]: { window: HOUR, max: 10 },
  },
} satisfies BetterAuthOptions["rateLimit"];

/**
 * Wrong passwords in a row for one account. Each network has its own count, so that the tries of
 * one do not stop the owner on another. The count of all networks together is higher, and one
 * network cannot fill it alone. Google and GitHub still work past both.
 */
export const WRONG_PASSWORDS = {
  network: { max: 10, windowMs: HOUR * 1000 },
  account: { max: 100, windowMs: HOUR * 1000 },
};

/** Accounts made with a password from one network in a day. */
export const NEW_ACCOUNTS = { max: 30, windowMs: 24 * HOUR * 1000 };

type Source = Request | Headers | undefined;

const networkOf = (source: Source, options: BetterAuthOptions) => (source && getIP(source, options)) || "unknown";

/** The keys of the two counts. The address of the account itself is not written in them. */
function wrongPasswordKeys(email: string, network: string) {
  const account = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  return { network: `auth:account:${account}:${network}`, account: `auth:account:${account}` };
}

async function refusePast(limit: Limit): Promise<void> {
  const { allowed, retryAfterSeconds } = await count(limit);
  if (allowed) return;
  throw new APIError(
    "TOO_MANY_REQUESTS",
    { message: "Too many requests. Please try again later." },
    { "X-Retry-After": String(retryAfterSeconds) },
  );
}

async function forgetWrongPasswords(email: string, network: string): Promise<void> {
  const keys = wrongPasswordKeys(email, network);
  await Promise.all([releaseRateLimit(keys.network), releaseRateLimit(keys.account)]);
}

/** Part of the `before` hook of src/lib/auth/server.ts, before `next`. */
export const beforeAuthRequest = (next: (ctx: never) => Promise<unknown>) =>
  createAuthMiddleware(async (ctx) => {
    if (ctx.path === SIGN_IN && typeof ctx.body?.email === "string") {
      // Counted before the password is checked, so that simultaneous tries cannot pass together;
      // the right password then clears the counts (afterAuthRequest).
      const keys = wrongPasswordKeys(ctx.body.email, networkOf(ctx.headers, ctx.context.options));
      await refusePast({ key: keys.network, ...WRONG_PASSWORDS.network });
      await refusePast({ key: keys.account, ...WRONG_PASSWORDS.account });
    }
    await next(ctx as never);
  });

/** The `after` hook: the right password was given. */
export const afterAuthRequest = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== SIGN_IN || !ctx.context.newSession) return;
  await forgetWrongPasswords(ctx.context.newSession.user.email, networkOf(ctx.headers, ctx.context.options));
});

/** For `onPasswordReset`: the owner has a new password. */
export const forgetAfterReset = (user: { email: string }, request: Request | undefined) =>
  forgetWrongPasswords(user.email, networkOf(request, {}));

type UserCreateHook = NonNullable<NonNullable<NonNullable<NonNullable<BetterAuthOptions["databaseHooks"]>["user"]>["create"]>["before"]>;

/**
 * Runs just before the account is written, once the request is known to be good: a refused sign-up
 * does not count, and simultaneous ones cannot pass together.
 */
export const limitNewAccounts: UserCreateHook = async (_user, ctx) => {
  if (ctx?.path !== SIGN_UP) return;
  await refusePast({ key: `auth:new-accounts:${networkOf(ctx.headers, ctx.context.options)}`, ...NEW_ACCOUNTS });
};
