import type { BetterAuthOptions } from "better-auth";

/**
 * Signing in to Nirlo with GitHub, through a GitHub OAuth App. It has nothing to do with the GitHub
 * App that publishes to repositories (GITHUB_APP_*, src/lib/integrations/github-app.ts).
 * Callback URL of the OAuth App: <site>/api/auth/callback/github.
 */
function credentials() {
  const clientId = process.env.GITHUB_LOGIN_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_LOGIN_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Without the two variables there is no button and no provider. */
export function isGithubSignInEnabled(): boolean {
  return credentials() !== null;
}

type ValidateUserInfo = NonNullable<NonNullable<BetterAuthOptions["user"]>["validateUserInfo"]>;

/** A new account needs an address that GitHub has confirmed. */
const requireConfirmedAddress: ValidateUserInfo = ({ user, source }) => {
  if (source.oauth?.providerId !== "github" || source.action !== "create-user") return;
  if (user.emailVerified !== true) return { error: "email_not_verified" };
};

/** Nirlo only needs to know who signs in: the access that GitHub gives is not saved. */
async function dropGithubTokens(account: Record<string, unknown>) {
  if (account.providerId !== "github") return;
  return { data: { ...account, accessToken: null, refreshToken: null } };
}

/**
 * What src/lib/auth/server.ts adds to its settings; nothing while GitHub sign-in is off. An address
 * that already has an account is joined to it only when both sides have confirmed it, which is the
 * default of Better Auth (test/github-sign-in.test.ts).
 */
export function githubSignInSettings() {
  const github = credentials();
  if (!github) return { providers: {}, user: {}, databaseHooks: undefined };
  return {
    // GitHub shows its list of accounts each time: many people have more than one.
    providers: { github: { ...github, prompt: "select_account" as const } },
    user: { validateUserInfo: requireConfirmedAddress },
    databaseHooks: { account: { create: { before: dropGithubTokens }, update: { before: dropGithubTokens } } },
  };
}
