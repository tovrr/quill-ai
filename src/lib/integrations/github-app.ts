/**
 * GitHub App authentication helpers (Track C.3 -- safe skeleton, ROADMAP.md).
 *
 * Mirrors the shape already used for Hermes (src/lib/chat/model-selection.ts)
 * and OpenClaw (src/lib/execution/service.ts): double/triple-gated, fully
 * inert unless the real credentials are configured. Confirmed with the user
 * 2026-08-14 ("ok onayliyorum") that this should ship as infrastructure
 * ahead of the user actually registering a GitHub App.
 *
 * The App needs "Request user authorization (OAuth) during installation" on,
 * with /api/github/callback as its callback URL: the callback then receives a
 * `code`, and fetchUserWritableRepoIds() lists the repos that person can write
 * to. The installation token covers those repos and no others.
 *
 * Connecting starts with the user's authorization, not with the installation
 * page: GitHub does not send people back from that page when the App is already
 * installed. The callback opens it only for a person with nothing to connect.
 *
 * GitHub App auth is a two-step flow, distinct from a plain OAuth App:
 *   1. Sign a short-lived JWT with the App's private key (RS256, node:crypto
 *      -- no new dependency, matches the existing secret-box.ts style of
 *      using node:crypto directly rather than pulling in a JWT library).
 *   2. Exchange that JWT for a per-installation access token via GitHub's
 *      REST API (POST /app/installations/{id}/access_tokens). That token is
 *      what's actually stored (encrypted) in githubConnections.accessTokenEnc
 *      and used for repo reads/writes.
 *
 * None of this can be exercised end-to-end without a real GitHub App -- see
 * isGithubAppConfigured() below, which every caller must check first.
 */

import { createPrivateKey, createSign } from "node:crypto";

const GITHUB_APP_ID = process.env.GITHUB_APP_ID ?? "";
const GITHUB_APP_PRIVATE_KEY = process.env.GITHUB_APP_PRIVATE_KEY ?? "";
const GITHUB_APP_SLUG = process.env.GITHUB_APP_SLUG ?? "";
const GITHUB_APP_CLIENT_ID = process.env.GITHUB_APP_CLIENT_ID ?? "";
const GITHUB_APP_CLIENT_SECRET = process.env.GITHUB_APP_CLIENT_SECRET ?? "";

/**
 * Whether a real GitHub App is configured. Every route/helper in this
 * feature must gate on this before doing anything -- with any of the five
 * env vars unset (today's default), GitHub publish/pull features must be
 * fully inert, matching the Hermes/OpenClaw/Apex skeleton pattern.
 */
export function isGithubAppConfigured(): boolean {
  return Boolean(
    GITHUB_APP_ID && GITHUB_APP_PRIVATE_KEY && GITHUB_APP_SLUG && GITHUB_APP_CLIENT_ID && GITHUB_APP_CLIENT_SECRET,
  );
}

/** Where "Connect GitHub" starts. GitHub returns to the App's callback URL with a `code`. */
export function getGithubAppAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({ client_id: GITHUB_APP_CLIENT_ID, state });
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

/** Public GitHub App installation URL, for a person with no installation to connect. */
export function getGithubAppInstallUrl(state: string): string {
  const params = new URLSearchParams({ state });
  return `https://github.com/apps/${GITHUB_APP_SLUG}/installations/new?${params.toString()}`;
}

/**
 * Sign a GitHub App JWT (RS256, 9-minute expiry per GitHub's 10-minute max).
 * Throws if GITHUB_APP_PRIVATE_KEY is not a valid PEM private key -- callers
 * must check isGithubAppConfigured() first and treat any throw here as a
 * hard configuration error, not a user-facing failure.
 */
function signAppJwt(): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iat: now - 60, // allow for clock drift
    exp: now + 9 * 60,
    iss: GITHUB_APP_ID,
  };

  const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const signingInput = `${encode(header)}.${encode(payload)}`;

  const privateKey = createPrivateKey(GITHUB_APP_PRIVATE_KEY);
  const signature = createSign("RSA-SHA256").update(signingInput).sign(privateKey).toString("base64url");

  return `${signingInput}.${signature}`;
}

/** Installation IDs are positive integers. Anything else never reaches a GitHub URL. */
export function isInstallationId(value: string): boolean {
  return /^[1-9]\d{0,19}$/.test(value);
}

const USER_REQUEST_TIMEOUT_MS = 10_000;

export type GithubUserTokenResult = { ok: true; token: string } | { ok: false; error: string };

/**
 * Exchange the `code` of the callback for a user access token. It only serves
 * to read what this person can access, and is never stored.
 */
export async function exchangeUserCode(code: string): Promise<GithubUserTokenResult> {
  if (!isGithubAppConfigured()) {
    return { ok: false, error: "github_app_not_configured" };
  }

  try {
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: GITHUB_APP_CLIENT_ID,
        client_secret: GITHUB_APP_CLIENT_SECRET,
        code,
      }),
      signal: AbortSignal.timeout(USER_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, error: `github_user_token_failed_${res.status}` };
    }

    // GitHub answers a bad code with a 200 and an `error` field.
    const data = (await res.json()) as { access_token?: unknown };
    if (typeof data.access_token !== "string" || !data.access_token) {
      return { ok: false, error: "github_user_token_refused" };
    }
    return { ok: true, token: data.access_token };
  } catch {
    return { ok: false, error: "github_user_token_error" };
  }
}

function userApiGet(path: string, userToken: string): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${userToken}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(USER_REQUEST_TIMEOUT_MS),
  });
}

export type GithubUserInstallationsResult = { ok: true; installationIds: string[] } | { ok: false; error: string };

/** The App's installations this person can access, the most recent first (100 at most). */
export async function fetchUserInstallationIds(userToken: string): Promise<GithubUserInstallationsResult> {
  try {
    const res = await userApiGet("/user/installations?per_page=100", userToken);
    if (!res.ok) {
      return { ok: false, error: `github_user_installations_failed_${res.status}` };
    }
    const { installations } = (await res.json()) as { installations: Array<{ id: number }> };
    return { ok: true, installationIds: installations.map((i) => i.id).sort((a, b) => b - a).map(String) };
  } catch {
    return { ok: false, error: "github_user_installations_error" };
  }
}

/** GitHub's limit on the repositories named in one installation token. */
const MAX_TOKEN_REPOS = 500;
const USER_REPOS_PAGE_SIZE = 100;
/** Read-only repos do not count towards the 500, so a very large organization needs its own stop. */
const USER_REPOS_MAX_PAGES = 10;

/** GitHub also answers 403 to a rate limit, which passes. Its headers do not always say so, its message does. */
async function isRateLimited(res: Response): Promise<boolean> {
  if (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")) return true;
  return /rate limit/i.test(await res.text());
}

export type GithubUserReposResult =
  | { ok: true; repoIds: number[] }
  /** `noAccess`: GitHub said no (403 or 404), as opposed to an error that may pass. */
  | { ok: false; error: string; noAccess: boolean };

/**
 * The repos of an installation that this person can write to (at most
 * 500, among the first 1,000 that GitHub lists), via GET /user/installations/{id}/repositories. GitHub answers 403 or 404
 * when the person has no access to the installation.
 */
export async function fetchUserWritableRepoIds(
  userToken: string,
  installationId: string,
): Promise<GithubUserReposResult> {
  if (!isInstallationId(installationId)) {
    return { ok: false, error: "github_installation_id_invalid", noAccess: false };
  }

  try {
    const repoIds: number[] = [];
    for (let page = 1; page <= USER_REPOS_MAX_PAGES && repoIds.length < MAX_TOKEN_REPOS; page++) {
      const res = await userApiGet(
        `/user/installations/${installationId}/repositories?per_page=${USER_REPOS_PAGE_SIZE}&page=${page}`,
        userToken,
      );
      if (!res.ok) {
        return {
          ok: false,
          error: `github_user_repos_failed_${res.status}`,
          noAccess: res.status === 404 || (res.status === 403 && !(await isRateLimited(res))),
        };
      }

      const { repositories } = (await res.json()) as {
        repositories: Array<{ id: number; permissions?: { push?: boolean } }>;
      };
      for (const repo of repositories) {
        if (repo.permissions?.push === true) repoIds.push(repo.id);
      }
      if (repositories.length < USER_REPOS_PAGE_SIZE) break;
    }
    return { ok: true, repoIds: repoIds.slice(0, MAX_TOKEN_REPOS) };
  } catch {
    return { ok: false, error: "github_user_repos_error", noAccess: false };
  }
}

export type GithubInstallationTokenResult =
  | { ok: true; token: string; expiresAt: Date }
  | { ok: false; error: string };

/**
 * Exchange the App JWT for a per-installation access token. This is the
 * token actually used for repo API calls (read/write). It covers `repoIds`
 * only: without that list GitHub would cover the whole installation, so an
 * empty one is refused here.
 */
export async function fetchInstallationAccessToken(
  installationId: string,
  repoIds: number[],
): Promise<GithubInstallationTokenResult> {
  if (!isGithubAppConfigured()) {
    return { ok: false, error: "github_app_not_configured" };
  }
  if (!isInstallationId(installationId)) {
    return { ok: false, error: "github_installation_id_invalid" };
  }
  if (repoIds.length === 0) {
    return { ok: false, error: "github_no_repos" };
  }

  let jwt: string;
  try {
    jwt = signAppJwt();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "jwt_sign_failed" };
  }

  try {
    const res = await fetch(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ repository_ids: repoIds }),
    });

    if (!res.ok) {
      return { ok: false, error: `github_token_exchange_failed_${res.status}` };
    }

    const data = (await res.json()) as { token: string; expires_at: string };
    return { ok: true, token: data.token, expiresAt: new Date(data.expires_at) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "github_token_exchange_error" };
  }
}

export type GithubInstallationInfoResult =
  | { ok: true; accountLogin: string; accountType: "User" | "Organization" }
  | { ok: false; error: string };

/**
 * Fetch installation metadata (account login/type) via GET
 * /app/installations/{id}, authenticated with the App JWT (not an
 * installation token -- this is an App-level endpoint).
 */
export async function fetchInstallationInfo(installationId: string): Promise<GithubInstallationInfoResult> {
  if (!isGithubAppConfigured()) {
    return { ok: false, error: "github_app_not_configured" };
  }
  if (!isInstallationId(installationId)) {
    return { ok: false, error: "github_installation_id_invalid" };
  }

  let jwt: string;
  try {
    jwt = signAppJwt();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "jwt_sign_failed" };
  }

  try {
    const res = await fetch(`https://api.github.com/app/installations/${installationId}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });

    if (!res.ok) {
      return { ok: false, error: `github_installation_lookup_failed_${res.status}` };
    }

    const data = (await res.json()) as { account: { login: string; type: "User" | "Organization" } };
    return { ok: true, accountLogin: data.account.login, accountType: data.account.type };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "github_installation_lookup_error" };
  }
}

export type GithubRepo = {
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
};

export type GithubRepoListResult =
  | { ok: true; repos: GithubRepo[] }
  | { ok: false; error: string };

/**
 * List repositories accessible to an installation token, via GET
 * /installation/repositories. Distinct from fetchInstallationInfo() above:
 * this call is authenticated with the per-installation access token (not
 * the App JWT), matching GitHub's requirement for this endpoint.
 */
export async function fetchInstallationRepos(installationToken: string): Promise<GithubRepoListResult> {
  try {
    const res = await fetch("https://api.github.com/installation/repositories", {
      method: "GET",
      headers: {
        Authorization: `token ${installationToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });

    if (!res.ok) {
      return { ok: false, error: `github_repo_list_failed_${res.status}` };
    }

    const data = (await res.json()) as {
      repositories: Array<{ id: number; full_name: string; private: boolean; default_branch: string }>;
    };

    return {
      ok: true,
      repos: data.repositories.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        private: r.private,
        defaultBranch: r.default_branch,
      })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "github_repo_list_error" };
  }
}

// ─── Repo file pull (Track C.3 PR 3) ─────────────────────────────────────────
//
// Fetches a repo's file tree + blob contents via GitHub's Git Data API
// (recursive tree + individual blob fetches). Text files only -- binary
// blobs (images, fonts, etc.) are skipped since Canvas artifacts are
// source-file bundles, not asset bundles. Hard caps on file count and total
// size to keep this a quick synchronous pull rather than something that
// needs background job infrastructure we don't have.

const PULL_MAX_FILES = 200;
const PULL_MAX_TOTAL_BYTES = 2 * 1024 * 1024; // 2 MB
const PULL_MAX_FILE_BYTES = 256 * 1024; // 256 KB per file

// Paths/extensions that are almost always binary or noise we don't want in
// a Canvas artifact -- skipped without even attempting a blob fetch.
const PULL_SKIP_PATTERNS = [
  /^node_modules\//,
  /^\.git\//,
  /^dist\//,
  /^build\//,
  /^\.next\//,
  /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|eot|pdf|zip|tar|gz|mp4|mov|mp3|wav|lock)$/i,
];

export type GithubPullResult =
  | { ok: true; files: Record<string, string>; skipped: string[]; truncated: boolean }
  | { ok: false; error: string };

/**
 * Pull a repo's text files into a flat { path: content } map, suitable for
 * FileBundleArtifact.payload.files (src/lib/builder/artifacts.ts). Uses the
 * Git Data API's recursive tree endpoint (one call to list everything) then
 * fetches blobs individually for files under the size/count caps.
 */
export async function pullRepoFiles(
  installationToken: string,
  repoFullName: string,
  branch: string,
): Promise<GithubPullResult> {
  const headers = {
    Authorization: `token ${installationToken}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };

  try {
    // 1. Resolve the branch to a commit SHA, then the commit to a tree SHA.
    const branchRes = await fetch(
      `https://api.github.com/repos/${repoFullName}/branches/${encodeURIComponent(branch)}`,
      { headers },
    );
    if (!branchRes.ok) {
      return { ok: false, error: `github_branch_lookup_failed_${branchRes.status}` };
    }
    const branchData = (await branchRes.json()) as { commit: { commit: { tree: { sha: string } } } };
    const treeSha = branchData.commit.commit.tree.sha;

    // 2. Fetch the full recursive tree in one call.
    const treeRes = await fetch(
      `https://api.github.com/repos/${repoFullName}/git/trees/${treeSha}?recursive=1`,
      { headers },
    );
    if (!treeRes.ok) {
      return { ok: false, error: `github_tree_fetch_failed_${treeRes.status}` };
    }
    const treeData = (await treeRes.json()) as {
      tree: Array<{ path: string; type: string; sha: string; size?: number }>;
      truncated?: boolean;
    };

    const blobs = treeData.tree.filter((entry) => entry.type === "blob");

    const files: Record<string, string> = {};
    const skipped: string[] = [];
    let totalBytes = 0;

    for (const entry of blobs) {
      if (Object.keys(files).length >= PULL_MAX_FILES) {
        skipped.push(entry.path);
        continue;
      }
      if (PULL_SKIP_PATTERNS.some((pattern) => pattern.test(entry.path))) {
        skipped.push(entry.path);
        continue;
      }
      if (entry.size !== undefined && entry.size > PULL_MAX_FILE_BYTES) {
        skipped.push(entry.path);
        continue;
      }
      if (totalBytes + (entry.size ?? 0) > PULL_MAX_TOTAL_BYTES) {
        skipped.push(entry.path);
        continue;
      }

      const blobRes = await fetch(`https://api.github.com/repos/${repoFullName}/git/blobs/${entry.sha}`, {
        headers,
      });
      if (!blobRes.ok) {
        skipped.push(entry.path);
        continue;
      }
      const blobData = (await blobRes.json()) as { content: string; encoding: string; size: number };

      if (blobData.encoding !== "base64") {
        skipped.push(entry.path);
        continue;
      }

      let decoded: string;
      try {
        decoded = Buffer.from(blobData.content, "base64").toString("utf8");
      } catch {
        skipped.push(entry.path);
        continue;
      }

      // Heuristic binary detection: a null byte anywhere means this almost
      // certainly isn't a text file GitHub's API just handed us as base64
      // without the earlier extension-based skip catching it.
      if (decoded.includes("\u0000")) {
        skipped.push(entry.path);
        continue;
      }

      files[entry.path] = decoded;
      totalBytes += blobData.size;
    }

    return { ok: true, files, skipped, truncated: Boolean(treeData.truncated) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "github_pull_error" };
  }
}

// ─── Publish (Track C.3 PR 4) ────────────────────────────────────────────────
//
// Commits a set of files to a NEW branch and opens a pull request against
// the repo's default branch. Deliberately never pushes to the default
// branch directly -- Boss Rule #2/#7 (main-branch protection) and
// ROADMAP.md's own requirement ("a user should never have Quill silently
// pushing to main") apply here exactly as they do to every other repo this
// agent touches. Uses the standard Git Data API sequence: base ref -> new
// branch ref -> blobs -> tree -> commit -> update ref -> open PR.

export type GithubPublishResult =
  | { ok: true; branch: string; prUrl: string; prNumber: number }
  | { ok: false; error: string };

export async function publishFilesAsPullRequest(
  installationToken: string,
  repoFullName: string,
  baseBranch: string,
  newBranch: string,
  files: Record<string, string | Buffer>,
  commitMessage: string,
  prTitle: string,
  prBody: string,
): Promise<GithubPublishResult> {
  const headers = {
    Authorization: `token ${installationToken}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
  };

  try {
    // 1. Resolve the base branch to its current commit SHA + tree SHA.
    const baseRes = await fetch(
      `https://api.github.com/repos/${repoFullName}/branches/${encodeURIComponent(baseBranch)}`,
      { headers },
    );
    if (!baseRes.ok) {
      return { ok: false, error: `github_base_branch_lookup_failed_${baseRes.status}` };
    }
    const baseData = (await baseRes.json()) as {
      commit: { sha: string; commit: { tree: { sha: string } } };
    };
    const baseCommitSha = baseData.commit.sha;
    const baseTreeSha = baseData.commit.commit.tree.sha;

    // 2. Create the new branch ref pointing at the base commit.
    const createRefRes = await fetch(`https://api.github.com/repos/${repoFullName}/git/refs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ref: `refs/heads/${newBranch}`, sha: baseCommitSha }),
    });
    if (!createRefRes.ok) {
      const status = createRefRes.status;
      if (status === 422) {
        return { ok: false, error: "github_branch_already_exists" };
      }
      return { ok: false, error: `github_branch_create_failed_${status}` };
    }

    // 3. Create a blob for each file.
    const treeEntries: Array<{ path: string; mode: "100644"; type: "blob"; sha: string }> = [];
    for (const [path, content] of Object.entries(files)) {
      const blobRes = await fetch(`https://api.github.com/repos/${repoFullName}/git/blobs`, {
        method: "POST",
        headers,
        body: JSON.stringify(
          typeof content === "string"
            ? { content, encoding: "utf-8" }
            : { content: content.toString("base64"), encoding: "base64" },
        ),
      });
      if (!blobRes.ok) {
        return { ok: false, error: `github_blob_create_failed_${blobRes.status}_${path}` };
      }
      const blobData = (await blobRes.json()) as { sha: string };
      treeEntries.push({ path, mode: "100644", type: "blob", sha: blobData.sha });
    }

    // 4. Create a new tree layered on top of the base tree.
    const treeRes = await fetch(`https://api.github.com/repos/${repoFullName}/git/trees`, {
      method: "POST",
      headers,
      body: JSON.stringify({ base_tree: baseTreeSha, tree: treeEntries }),
    });
    if (!treeRes.ok) {
      return { ok: false, error: `github_tree_create_failed_${treeRes.status}` };
    }
    const newTreeData = (await treeRes.json()) as { sha: string };

    // 5. Create the commit.
    const commitRes = await fetch(`https://api.github.com/repos/${repoFullName}/git/commits`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: commitMessage,
        tree: newTreeData.sha,
        parents: [baseCommitSha],
      }),
    });
    if (!commitRes.ok) {
      return { ok: false, error: `github_commit_create_failed_${commitRes.status}` };
    }
    const newCommitData = (await commitRes.json()) as { sha: string };

    // 6. Point the new branch ref at the new commit.
    const updateRefRes = await fetch(
      `https://api.github.com/repos/${repoFullName}/git/refs/heads/${encodeURIComponent(newBranch)}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ sha: newCommitData.sha }),
      },
    );
    if (!updateRefRes.ok) {
      return { ok: false, error: `github_ref_update_failed_${updateRefRes.status}` };
    }

    // 7. Open the pull request -- newBranch -> baseBranch. Never the reverse.
    const prRes = await fetch(`https://api.github.com/repos/${repoFullName}/pulls`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: prTitle,
        body: prBody,
        head: newBranch,
        base: baseBranch,
      }),
    });
    if (!prRes.ok) {
      return { ok: false, error: `github_pr_create_failed_${prRes.status}` };
    }
    const prData = (await prRes.json()) as { html_url: string; number: number };

    return { ok: true, branch: newBranch, prUrl: prData.html_url, prNumber: prData.number };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "github_publish_error" };
  }
}
