import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { oneTimeToken } from "better-auth/plugins/one-time-token";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { beforeAccountDeletion } from "@/lib/account/deletion";
import { CONFIRM_LINK_SECONDS, sendEmailConfirmation } from "@/lib/auth/email-confirmation";
import { githubSignInSettings } from "@/lib/auth/github-sign-in";
import { RESET_LINK_SECONDS, sendPasswordReset } from "@/lib/auth/password-reset";
import { afterPasswordReset, beforePasswordReset } from "@/lib/auth/password-reset-cleanup";
import { resolveAuthSecret } from "@/lib/auth/secret";
import { afterAuthRequest, beforeAuthRequest, forgetAfterReset, limitNewAccounts, signInRateLimit } from "@/lib/auth/sign-in-limits";
import { isEmailConfigured } from "@/lib/email/send";

const secret = resolveAuthSecret();

function normalizeOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;

  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

function parseCsv(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function resolveBaseUrl(): string | undefined {
  const explicit = normalizeOrigin(process.env.BETTER_AUTH_URL);
  if (explicit) return explicit;

  const publicUrl = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (publicUrl) return publicUrl;

  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) {
    const withProtocol = vercel.startsWith("http") ? vercel : `https://${vercel}`;
    return normalizeOrigin(withProtocol);
  }

  return undefined;
}

function resolveTrustedOrigins(baseURL: string | undefined): string[] | undefined {
  const configured = parseCsv(process.env.BETTER_AUTH_TRUSTED_ORIGINS)
    .map((origin) => normalizeOrigin(origin))
    .filter((origin): origin is string => Boolean(origin));

  const values = new Set<string>();

  if (baseURL) values.add(baseURL);

  const publicUrl = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (publicUrl) values.add(publicUrl);

  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) {
    const withProtocol = vercel.startsWith("http") ? vercel : `https://${vercel}`;
    const origin = normalizeOrigin(withProtocol);
    if (origin) values.add(origin);
  }

  for (const origin of configured) {
    values.add(origin);
  }

  return values.size > 0 ? [...values] : undefined;
}

const baseURL = resolveBaseUrl();
const trustedOrigins = resolveTrustedOrigins(baseURL);
const github = githubSignInSettings();

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.users,
      session: schema.sessions,
      account: schema.accounts,
      verification: schema.verifications,
    },
  }),
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    // Off until the email service and the address of the site are set: /forgot-password then says so.
    // The link always uses the address of the settings.
    sendResetPassword:
      baseURL && isEmailConfigured()
        ? ({ user, token }) => sendPasswordReset({ user, token, origin: baseURL })
        : undefined,
    resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
    // Whoever knew the old password is signed out everywhere.
    revokeSessionsOnPasswordReset: true,
    onPasswordReset: async (data, request) => {
      await afterPasswordReset(data);
      await forgetAfterReset(data.user, request);
    },
  },
  emailVerification: {
    // Off until the email service is set up. Signing in never waits for it: only the free trial
    // does (src/lib/auth/entitlements.ts).
    sendVerificationEmail:
      baseURL && isEmailConfigured()
        ? ({ user, token }, request) => sendEmailConfirmation({ user, token, origin: baseURL, request })
        : undefined,
    sendOnSignUp: true,
    expiresIn: CONFIRM_LINK_SECONDS,
  },
  rateLimit: signInRateLimit,
  hooks: { before: beforeAuthRequest(beforePasswordReset), after: afterAuthRequest },
  verification: {
    // A copy of the table gives no working link.
    storeIdentifier: { default: "plain", overrides: { "reset-password:": "hashed" } },
  },
  user: {
    // Settings > Account > Delete account. The rows of the user go with it: the foreign keys of
    // the live database must match src/db/schema.ts. Better Auth asks for a session less than a day old.
    deleteUser: { enabled: true, beforeDelete: beforeAccountDeletion },
    ...github.user,
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    },
    ...github.providers,
  },
  databaseHooks: { ...github.databaseHooks, user: { create: { before: limitNewAccounts } } },
  secret,
  baseURL,
  trustedOrigins,
  plugins: [
    // Hands a session from the system browser to the Android app (src/lib/mobile-auth.ts).
    // Tokens are minted only by /api/mobile/auth/finish (server side), live 2 minutes, are
    // stored hashed in the verification table and work once.
    oneTimeToken({ expiresIn: 2, storeToken: "hashed", disableClientRequest: true }),
  ],
});
