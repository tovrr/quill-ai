import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { logAuditEvent } from "@/lib/data/audit-log";
import { createApiRequestContext, logApiCompletion, logApiStart, withRequestHeaders } from "@/lib/observability/logging";
import {
  exchangeUserCode,
  fetchInstallationAccessToken,
  fetchInstallationInfo,
  fetchUserInstallationIds,
  fetchUserWritableRepoIds,
  getGithubAppInstallUrl,
  isGithubAppConfigured,
  isInstallationId,
} from "@/lib/integrations/github-app";
import { getGithubConnectionInfoByUserId, upsertGithubConnection } from "@/lib/data/db-helpers";

export const dynamic = "force-dynamic";

/** Installations tried when GitHub names none. */
const MAX_INSTALLATIONS_TRIED = 5;

// GET /api/github/callback -- GitHub redirects here after the user authorizes
// the GitHub App, with the OAuth `code` of that user and our `state` param.
// After an installation, `installation_id` and `setup_action` come with them;
// without them, the App may already be installed, so we look for it.
//
// Safe skeleton (Track C.3, ROADMAP.md): with no GitHub App configured this
// always 302s to an error page before touching the network. Once a real App
// is registered, this reads which repos of the installation the user can write
// to, asks for an installation token limited to those repos (see
// github-app.ts) and stores it encrypted via upsertGithubConnection.
export async function GET(req: NextRequest) {
  const context = createApiRequestContext(req, "/api/github/callback");
  const url = new URL(req.url);
  const namedInstallationId = url.searchParams.get("installation_id");
  const code = url.searchParams.get("code");
  const setupAction = url.searchParams.get("setup_action");
  const state = url.searchParams.get("state");

  const session = await auth.api.getSession({ headers: await nextHeaders() });
  if (!session?.user?.id) {
    logApiStart(context);
    logApiCompletion(context, { status: 401, error: "unauthorized" });
    return withRequestHeaders(NextResponse.redirect(new URL("/workspace?error=github_unauthorized", req.url)), context.requestId);
  }

  context.userId = session.user.id;
  logApiStart(context);

  if (!isGithubAppConfigured()) {
    logApiCompletion(context, { status: 302, error: "github_app_not_configured" });
    return withRequestHeaders(NextResponse.redirect(new URL("/workspace?error=github_misconfigured", req.url)), context.requestId);
  }

  const cookieState = req.cookies.get("quill_github_oauth_state")?.value;
  if (!state || !cookieState || state !== cookieState) {
    logApiCompletion(context, { status: 400, error: "oauth_state_mismatch" });
    return withRequestHeaders(NextResponse.redirect(new URL("/workspace?error=github_state", req.url)), context.requestId);
  }

  if (setupAction === "request") {
    // User requested installation on an org where they aren't an admin --
    // GitHub queues it for org-admin approval; there's no installation_id yet.
    logApiCompletion(context, { status: 302, error: "github_install_pending" });
    return withRequestHeaders(NextResponse.redirect(new URL("/workspace?github=pending", req.url)), context.requestId);
  }

  if (!code || (namedInstallationId !== null && !isInstallationId(namedInstallationId))) {
    logApiCompletion(context, { status: 302, error: "github_invalid" });
    return withRequestHeaders(NextResponse.redirect(new URL("/workspace?error=github_invalid", req.url)), context.requestId);
  }

  try {
    const userToken = await exchangeUserCode(code);
    const target = userToken.ok
      ? await findInstallation(userToken.token, namedInstallationId, session.user.id)
      : userToken;
    if (!target.ok) {
      if (target.error === "github_not_installed") {
        logApiCompletion(context, { status: 302 });
        return withRequestHeaders(NextResponse.redirect(getGithubAppInstallUrl(state)), context.requestId);
      }
      logApiCompletion(context, { status: 302, error: target.error });
      return withRequestHeaders(NextResponse.redirect(new URL("/workspace?error=github_token_failed", req.url)), context.requestId);
    }

    const { installationId, repoIds } = target;
    const tokenResult = await fetchInstallationAccessToken(installationId, repoIds);
    if (!tokenResult.ok) {
      logApiCompletion(context, { status: 302, error: tokenResult.error });
      return withRequestHeaders(NextResponse.redirect(new URL("/workspace?error=github_token_failed", req.url)), context.requestId);
    }

    // GitHub's installation access-token response doesn't include account
    // login/type directly, so we fetch it separately via
    // GET /app/installations/{id} (App-JWT authenticated, not the
    // installation token) -- see fetchInstallationInfo in github-app.ts.
    // Falls back to "unknown"/"User" if this secondary call
    // fails so the connection still gets saved (the access token itself is
    // what matters for repo operations; display metadata is best-effort).
    const infoResult = await fetchInstallationInfo(installationId);
    await upsertGithubConnection({
      userId: session.user.id,
      installationId,
      accountLogin: infoResult.ok ? infoResult.accountLogin : "unknown",
      accountType: infoResult.ok ? infoResult.accountType : "User",
      accessToken: tokenResult.token,
      accessTokenExpiresAt: tokenResult.expiresAt,
    });

    logAuditEvent({
      action: "github.connection.created",
      userId: session.user.id,
      requestId: context.requestId,
      metadata: { installationId },
    });

    const response = NextResponse.redirect(new URL("/workspace?connected=github", req.url));
    response.cookies.delete("quill_github_oauth_state");
    logApiCompletion(context, { status: 302 });
    return withRequestHeaders(response, context.requestId);
  } catch {
    logApiCompletion(context, { status: 302, error: "github_unknown" });
    return withRequestHeaders(NextResponse.redirect(new URL("/workspace?error=github_unknown", req.url)), context.requestId);
  }
}

type InstallationTarget = { ok: true; installationId: string; repoIds: number[] } | { ok: false; error: string };

/**
 * The installation to connect, with the repos this user can write to in it:
 * the one GitHub named, or else the first with such repos, starting with the
 * one already saved for this user, then the most recent. Only a clear refusal
 * from GitHub moves on to the next: after a passing error, the user could end
 * up on another account without knowing it.
 */
async function findInstallation(userToken: string, named: string | null, userId: string): Promise<InstallationTarget> {
  if (named) {
    const repos = await fetchUserWritableRepoIds(userToken, named);
    if (!repos.ok) return repos;
    if (repos.repoIds.length === 0) return { ok: false, error: "github_no_repos" };
    return { ok: true, installationId: named, repoIds: repos.repoIds };
  }

  const installations = await fetchUserInstallationIds(userToken);
  if (!installations.ok) return installations;

  const saved = (await getGithubConnectionInfoByUserId(userId))?.installationId;
  const ids = installations.installationIds;
  const ordered = saved && ids.includes(saved) ? [saved, ...ids.filter((id) => id !== saved)] : ids;

  let refusal: InstallationTarget | null = null;
  for (const installationId of ordered.slice(0, MAX_INSTALLATIONS_TRIED)) {
    const repos = await fetchUserWritableRepoIds(userToken, installationId);
    if (repos.ok) {
      if (repos.repoIds.length > 0) return { ok: true, installationId, repoIds: repos.repoIds };
    } else if (repos.noAccess) {
      refusal = repos;
    } else {
      return repos;
    }
  }
  return refusal ?? { ok: false, error: "github_not_installed" };
}
