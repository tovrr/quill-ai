import { createHash, createHmac, randomUUID } from "node:crypto";
import { APIError, createAuthMiddleware, getIP } from "better-auth/api";
import type { BetterAuthOptions } from "better-auth";
import { checkRateLimit, checkRateLimitInMemory, releaseRateLimit } from "@/lib/observability/rate-limit";

/**
 * The limits of Better Auth, counted in one place for all the server instances: its own counter
 * lives in the memory of each.
 */

type Limit = { key: string; max: number; windowMs: number };

/** Up to this many requests per window, a rule guards a password or an e-mail and is counted for all instances. */
const STRICT_MAX = 60;

/** When the shared counter cannot answer, a sleeping database for example, this instance counts alone: nobody is locked out. */
export async function count(limit: Limit) {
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
  // Every try, good or not, by address of the network: a class of thirty people shares one.
  customRules: {
    [SIGN_IN]: { window: 15 * 60, max: STRICT_MAX },
    [SIGN_UP]: { window: HOUR, max: 40 },
  },
} satisfies BetterAuthOptions["rateLimit"];

/**
 * Wrong passwords in a row for one account. Each network has its own count, so that the tries of
 * one do not stop the owner on another. The count of all networks together is higher, and one
 * network cannot fill it alone. A browser where the owner has already signed in has a count of its
 * own instead of these two, so the tries of others never stop it. Google and GitHub still work past all.
 */
export const WRONG_PASSWORDS = {
  network: { max: 10, windowMs: HOUR * 1000 },
  account: { max: 100, windowMs: HOUR * 1000 },
  knownBrowser: { max: 10, windowMs: HOUR * 1000 },
};

/** Accounts made with a password from one network in a day. */
export const NEW_ACCOUNTS = { max: 30, windowMs: 24 * HOUR * 1000 };

type Source = Request | Headers | undefined;

/**
 * One subscriber often holds a whole block of IPv6 addresses, wider than the /64 of Better Auth. The
 * counts of one account can group wide, as only that account is concerned; new accounts group less,
 * as the phones of an operator share the wider blocks.
 */
const IPV6_BLOCK = { account: 48, newAccounts: 56 };

function networkOf(source: Source, options: BetterAuthOptions, ipv6Subnet: number): string {
  if (!source) return "unknown";
  const advanced = { ...options.advanced, ipAddress: { ...options.advanced?.ipAddress, ipv6Subnet } };
  return getIP(source, { ...options, advanced }) || "unknown";
}

/** The network of a visitor without an account, for a daily limit: grouped like the one of new accounts. */
export const guestNetwork = (request: Request) => networkOf(request, {}, IPV6_BLOCK.newAccounts);

/** The keys of the two counts. The address of the account itself is not written in them. */
function wrongPasswordKeys(email: string, network: string) {
  const account = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  return { network: `auth:account:${account}:${network}`, account: `auth:account:${account}` };
}

/** How long a browser stays known after its last session was opened or renewed. */
const KNOWN_BROWSER_SECONDS = 365 * 24 * HOUR;

type AuthContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * The signed cookie of a browser where this account has signed in. It opens nothing: it only
 * chooses which count a wrong password goes to. One per account, and its value holds a mark of the
 * account and of its password, so that it is worth nothing for another account, nor after a new password.
 */
function knownBrowserCookie(ctx: AuthContext, givenEmail: string) {
  const { secret } = ctx.context;
  const email = givenEmail.trim().toLowerCase();
  const digest = (text: string) => createHmac("sha256", secret).update(`known-browser:${text}`).digest("hex");
  const { name, attributes } = ctx.context.createAuthCookie(`known_browser_${digest(email).slice(0, 16)}`, { maxAge: KNOWN_BROWSER_SECONDS });

  async function currentMark(): Promise<string> {
    const found = await ctx.context.internalAdapter.findUserByEmail(email, { includeAccounts: true });
    const password = found?.accounts.find(({ providerId }) => providerId === "credential")?.password ?? "";
    return digest(`${email}:${password}`);
  }

  return {
    /** The id of this browser, or null when the account has not signed in here with its current password. */
    async read(): Promise<string | null> {
      const value = await ctx.getSignedCookie(name, secret);
      if (!value) return null;
      const [mark, id] = value.split(".");
      return id && mark === (await currentMark()) ? id : null;
    },
    write: async (id: string) => ctx.setSignedCookie(name, `${await currentMark()}.${id}`, secret, attributes),
  };
}

const knownBrowserKey = (id: string) => `auth:known-browser:${id}`;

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
      const browser = await knownBrowserCookie(ctx, ctx.body.email).read();
      if (browser) {
        await refusePast({ key: knownBrowserKey(browser), ...WRONG_PASSWORDS.knownBrowser });
      } else {
        const keys = wrongPasswordKeys(ctx.body.email, networkOf(ctx.headers, ctx.context.options, IPV6_BLOCK.account));
        await refusePast({ key: keys.network, ...WRONG_PASSWORDS.network });
        await refusePast({ key: keys.account, ...WRONG_PASSWORDS.account });
      }
    }
    // Nothing is returned: Better Auth would take it for the answer.
    await next(ctx as never);
  });

/** The requests that have just set a new password, for the `after` hook: Better Auth does not tell it whose. */
const passwordResets = new WeakMap<Request, string>();

/** The `after` hook. A session was opened or renewed, in any way: this browser is known from now on. */
export const afterAuthRequest = createAuthMiddleware(async (ctx) => {
  // So is the browser where the owner chose a new password, with the link of the e-mail.
  const resetEmail = ctx.request && passwordResets.get(ctx.request);
  if (resetEmail) {
    // The new password is already saved: a failure here must not tell the owner that it is not.
    await knownBrowserCookie(ctx, resetEmail).write(randomUUID()).catch((error: unknown) => {
      // The name only: the message of a failed query holds the address.
      console.warn(JSON.stringify({ event: "known_browser.failed", error: error instanceof Error ? error.name : "unknown" }));
    });
  }
  if (!ctx.context.newSession) return;
  const { email } = ctx.context.newSession.user;
  const cookie = knownBrowserCookie(ctx, email);
  const browser = await cookie.read();
  await cookie.write(browser ?? randomUUID());
  if (ctx.path !== SIGN_IN) return;
  // The right password was given. From a known browser, the counts of the others stay as they are.
  if (browser) await releaseRateLimit(knownBrowserKey(browser));
  else await forgetWrongPasswords(email, networkOf(ctx.headers, ctx.context.options, IPV6_BLOCK.account));
});

/** For `onPasswordReset`: the owner has a new password. */
export const forgetAfterReset = (user: { email: string }, request: Request | undefined) => {
  if (request) passwordResets.set(request, user.email);
  return forgetWrongPasswords(user.email, networkOf(request, {}, IPV6_BLOCK.account));
};

type UserCreateHook = NonNullable<NonNullable<NonNullable<NonNullable<BetterAuthOptions["databaseHooks"]>["user"]>["create"]>["before"]>;

/**
 * Runs just before the account is written, once the request is known to be good: a refused sign-up
 * does not count, and simultaneous ones cannot pass together.
 */
export const limitNewAccounts: UserCreateHook = async (_user, ctx) => {
  if (ctx?.path !== SIGN_UP) return;
  await refusePast({ key: `auth:new-accounts:${networkOf(ctx.headers, ctx.context.options, IPV6_BLOCK.newAccounts)}`, ...NEW_ACCOUNTS });
};
