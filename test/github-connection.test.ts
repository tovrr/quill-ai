import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  session: { user: { id: "user_1" } } as { user: { id: string } } | null,
  saved: undefined as { installationId: string; accessTokenExpiresAt?: Date } | undefined,
  upsert: vi.fn(async (_input: Record<string, unknown>) => ({})),
  audit: vi.fn(),
}));

vi.hoisted(async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  process.env.GITHUB_APP_ID = "1";
  process.env.GITHUB_APP_SLUG = "app-under-test";
  process.env.GITHUB_APP_CLIENT_ID = "client";
  process.env.GITHUB_APP_CLIENT_SECRET = "not-a-real-value";
  process.env.GITHUB_APP_PRIVATE_KEY = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  }).privateKey;
});

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => mocks.session } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/data/audit-log", () => ({ logAuditEvent: mocks.audit }));
vi.mock("@/lib/data/db-helpers", () => ({
  getGithubConnectionInfoByUserId: async () => mocks.saved,
  upsertGithubConnection: mocks.upsert,
}));

import { GET as readStatus } from "@/app/api/github/status/route";
import { GET as startConnection } from "@/app/api/github/auth/route";
import { GET as finishInstall } from "@/app/api/github/callback/route";
import { fetchInstallationAccessToken, fetchUserWritableRepoIds } from "@/lib/integrations/github-app";

type Repo = { id: number; permissions?: { push?: boolean } };

/** A small GitHub: one valid code, and the repos its user can reach in each installation. */
const github = {
  repos: {} as Record<string, Repo[]>,
  mintStatus: 201,
  /** The call that fails, and how. */
  failure: null as { on: string; how: () => Response } | null,
  calls: [] as { url: string; authorization: string | null; body: Record<string, unknown> | null }[],
};

const writable = (id: number): Repo => ({ id, permissions: { push: true } });

async function fakeFetch(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  const authorization = new Headers(init?.headers).get("authorization");
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  github.calls.push({ url: input, authorization, body });

  if (github.failure && url.pathname === github.failure.on) return github.failure.how();
  if (url.href === "https://github.com/login/oauth/access_token") {
    return Response.json(body.code === "good-code" ? { access_token: "user-token" } : { error: "bad_verification_code" });
  }
  if (url.pathname === "/user/installations") {
    if (authorization !== "Bearer user-token") return Response.json({}, { status: 401 });
    return Response.json({ installations: Object.keys(github.repos).map((id) => ({ id: Number(id) })) });
  }
  const userRepos = url.pathname.match(/^\/user\/installations\/(\d+)\/repositories$/);
  if (userRepos) {
    const repos = github.repos[userRepos[1]];
    if (authorization !== "Bearer user-token" || !repos) return Response.json({}, { status: 404 });
    const page = Number(url.searchParams.get("page"));
    const size = Number(url.searchParams.get("per_page"));
    return Response.json({ repositories: repos.slice((page - 1) * size, page * size) });
  }
  if (/^\/app\/installations\/\d+\/access_tokens$/.test(url.pathname)) {
    return Response.json({ token: "installation-token", expires_at: "2027-01-01T00:00:00Z" }, { status: github.mintStatus });
  }
  if (/^\/app\/installations\/\d+$/.test(url.pathname)) {
    return Response.json({ account: { login: "someone", type: "User" } });
  }
  throw new Error(`unexpected call: ${input}`);
}

const minted = () => github.calls.filter((call) => call.url.endsWith("/access_tokens"));

async function finish(params: Record<string, string>, cookie = "state-1") {
  const url = new URL("https://nirlo.test/api/github/callback");
  url.search = new URLSearchParams({ state: "state-1", setup_action: "install", ...params }).toString();
  const res = await finishInstall(new NextRequest(url, { headers: { cookie: `quill_github_oauth_state=${cookie}` } }));
  const location = new URL(res.headers.get("location")!);
  return location.origin === "https://nirlo.test" ? location.search : location.href;
}

beforeEach(() => {
  mocks.session = { user: { id: "user_1" } };
  mocks.saved = undefined;
  mocks.upsert.mockClear();
  mocks.audit.mockClear();
  github.repos = { "100": [writable(7), writable(8)] };
  github.mintStatus = 201;
  github.failure = null;
  github.calls = [];
  vi.stubGlobal("fetch", fakeFetch);
});

describe("GitHub App callback", () => {
  it("saves the connection, with a token limited to the repos the user can write to", async () => {
    github.repos["100"].push({ id: 9, permissions: { push: false } }, { id: 10 });

    expect(await finish({ code: "good-code", installation_id: "100" })).toBe("?connected=github");

    expect(minted()).toHaveLength(1);
    expect(minted()[0].body).toEqual({ repository_ids: [7, 8] });
    expect(mocks.upsert).toHaveBeenCalledOnce();
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({
      userId: "user_1",
      installationId: "100",
      accessToken: "installation-token",
    });
    expect(JSON.stringify(mocks.upsert.mock.calls)).not.toContain("user-token");
  });

  it("reads every page of repos", async () => {
    github.repos["100"] = Array.from({ length: 250 }, (_, i) => writable(i + 1));
    await finish({ code: "good-code", installation_id: "100" });
    expect(minted()[0].body?.repository_ids).toHaveLength(250);
  });

  it("stops at the 500 repos GitHub accepts", async () => {
    github.repos["100"] = Array.from({ length: 700 }, (_, i) => writable(i + 1));
    await finish({ code: "good-code", installation_id: "100" });
    expect(minted()[0].body?.repository_ids).toHaveLength(500);
  });

  it.each([
    ["an installation the user cannot access", { code: "good-code", installation_id: "200" }, "github_token_failed"],
    ["a code GitHub refuses", { code: "bad-code", installation_id: "100" }, "github_token_failed"],
    ["a missing code", { installation_id: "100" }, "github_invalid"],
    ["an empty installation id", { code: "good-code", installation_id: "" }, "github_invalid"],
    ["an installation id that is not a number", { code: "good-code", installation_id: "100/../200" }, "github_invalid"],
  ])("saves nothing for %s", async (_name, params, error) => {
    expect(await finish(params as Record<string, string>)).toBe(`?error=${error}`);
    expect(minted()).toHaveLength(0);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("saves nothing when the user can only read the repos", async () => {
    github.repos["100"] = [{ id: 7, permissions: { push: false } }];
    expect(await finish({ code: "good-code", installation_id: "100" })).toBe("?error=github_token_failed");
    expect(minted()).toHaveLength(0);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("saves nothing when GitHub refuses the installation token", async () => {
    github.mintStatus = 422;
    expect(await finish({ code: "good-code", installation_id: "100" })).toBe("?error=github_token_failed");
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("calls GitHub for nobody without a session or with another state", async () => {
    expect(await finish({ code: "good-code", installation_id: "100" }, "state-2")).toBe("?error=github_state");
    mocks.session = null;
    expect(await finish({ code: "good-code", installation_id: "100" })).toBe("?error=github_unauthorized");
    expect(github.calls).toHaveLength(0);
  });
});

const errorsThatPass: [string, () => Response][] = [
  ["a server error", () => Response.json({}, { status: 502 })],
  ["a rate limit", () => Response.json({}, { status: 403, headers: { "x-ratelimit-remaining": "0" } })],
  ["a secondary rate limit", () => Response.json({ message: "You have exceeded a secondary rate limit" }, { status: 403 })],
  ["a timeout", () => { throw new DOMException("timed out", "TimeoutError"); }],
];

describe("connecting when the App is already installed", () => {
  const reconnect = () => finish({ code: "good-code", setup_action: "" });

  it("starts with the user's authorization and keeps its state in a cookie", async () => {
    const res = await startConnection(new Request("https://nirlo.test/api/github/auth"));
    const location = new URL(res.headers.get("location")!);
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe("client");
    expect(res.headers.get("set-cookie")).toContain(`quill_github_oauth_state=${location.searchParams.get("state")}`);
    expect(location.href).not.toContain("not-a-real-value");
  });

  it("renews the connection, with the same limit on repos", async () => {
    github.repos["100"].push({ id: 9, permissions: { push: false } });
    expect(await reconnect()).toBe("?connected=github");
    expect(minted()).toHaveLength(1);
    expect(minted()[0].url).toContain("/installations/100/");
    expect(minted()[0].body).toEqual({ repository_ids: [7, 8] });
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({ userId: "user_1", installationId: "100" });
  });

  it("keeps the saved installation, or else takes the most recent", async () => {
    github.repos["300"] = [writable(30)];
    await reconnect();
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({ installationId: "300" });
    mocks.saved = { installationId: "100" };
    await reconnect();
    expect(mocks.upsert.mock.calls[1][0]).toMatchObject({ installationId: "100" });
  });

  it("does not use a saved installation the user cannot access any more", async () => {
    mocks.saved = { installationId: "200" };
    await reconnect();
    expect(github.calls.some((call) => call.url.includes("/installations/200"))).toBe(false);
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({ installationId: "100" });
  });

  it("skips an installation where the user can only read", async () => {
    github.repos["300"] = [{ id: 30, permissions: { push: false } }];
    await reconnect();
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({ installationId: "100" });
  });

  it.each(errorsThatPass)("does not switch away from the saved installation after %s", async (_name, how) => {
    github.repos["300"] = [writable(30)];
    mocks.saved = { installationId: "100" };
    github.failure = { on: "/user/installations/100/repositories", how };
    expect(await reconnect()).toBe("?error=github_token_failed");
    expect(minted()).toHaveLength(0);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it.each(["/login/oauth/access_token", "/user/installations", "/app/installations/100/access_tokens"])(
    "changes nothing when %s fails",
    async (on) => {
      for (const [, how] of errorsThatPass) {
        github.failure = { on, how };
        expect(await reconnect()).toBe("?error=github_token_failed");
      }
      expect(mocks.upsert).not.toHaveBeenCalled();
    },
  );

  it("changes nothing when the user declines on GitHub", async () => {
    expect(await finish({ error: "access_denied", setup_action: "" })).toBe("?error=github_invalid");
    expect(github.calls).toHaveLength(0);
  });

  it("offers to connect again once the saved token has expired", async () => {
    const connected = async () => (await (await readStatus()).json()).connected;
    mocks.saved = { installationId: "100", accessTokenExpiresAt: new Date(Date.now() + 60_000) };
    expect(await connected()).toBe(true);
    mocks.saved = { installationId: "100", accessTokenExpiresAt: new Date(Date.now() - 1) };
    expect(await connected()).toBe(false);
  });

  it.each([403, 404])("goes past an installation GitHub refuses with %s, and reports it when it is the only one", async (status) => {
    github.repos["300"] = [writable(30)];
    mocks.saved = { installationId: "300" };
    github.failure = {
      on: "/user/installations/300/repositories",
      how: () => Response.json({ message: "This installation has been suspended" }, { status }),
    };
    expect(await reconnect()).toBe("?connected=github");
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({ installationId: "100" });
    delete github.repos["100"];
    expect(await reconnect()).toBe("?error=github_token_failed");
    expect(mocks.upsert).toHaveBeenCalledOnce();
  });

  it("opens the installation page when there is nothing to connect", async () => {
    github.repos = {};
    expect(await reconnect()).toBe("https://github.com/apps/app-under-test/installations/new?state=state-1");
    expect(minted()).toHaveLength(0);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("saves nothing for a code GitHub refuses", async () => {
    expect(await finish({ code: "bad-code", setup_action: "" })).toBe("?error=github_token_failed");
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});

describe("GitHub App helpers", () => {
  it("stops after 10 pages of repos the user can only read", async () => {
    github.repos["100"] = Array.from({ length: 1500 }, (_, i) => ({ id: i + 1, permissions: { push: false } }));
    expect(await fetchUserWritableRepoIds("user-token", "100")).toEqual({ ok: true, repoIds: [] });
    expect(github.calls).toHaveLength(10);
  });

  it("never asks for a token without a list of repos", async () => {
    expect(await fetchInstallationAccessToken("100", [])).toEqual({ ok: false, error: "github_no_repos" });
    expect(github.calls).toHaveLength(0);
  });

  it.each(["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_SLUG", "GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET"])(
    "stays off without %s",
    async (name) => {
      vi.resetModules();
      vi.stubEnv(name, "");
      const fresh = await import("@/lib/integrations/github-app");
      expect(fresh.isGithubAppConfigured()).toBe(false);
      vi.unstubAllEnvs();
    },
  );
});
