import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  session: { user: { id: "user_1" } } as { user: { id: string } } | null,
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
vi.mock("@/lib/data/db-helpers", () => ({ upsertGithubConnection: mocks.upsert }));

import { GET as finishInstall } from "@/app/api/github/callback/route";
import { fetchInstallationAccessToken } from "@/lib/integrations/github-app";

type Repo = { id: number; permissions?: { push?: boolean } };

/** A small GitHub: one valid code, and the repos its user can reach in each installation. */
const github = {
  repos: {} as Record<string, Repo[]>,
  mintStatus: 201,
  calls: [] as { url: string; authorization: string | null; body: Record<string, unknown> | null }[],
};

const writable = (id: number): Repo => ({ id, permissions: { push: true } });

async function fakeFetch(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  const authorization = new Headers(init?.headers).get("authorization");
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  github.calls.push({ url: input, authorization, body });

  if (url.href === "https://github.com/login/oauth/access_token") {
    return Response.json(body.code === "good-code" ? { access_token: "user-token" } : { error: "bad_verification_code" });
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
  return new URL(res.headers.get("location")!).search;
}

beforeEach(() => {
  mocks.session = { user: { id: "user_1" } };
  mocks.upsert.mockClear();
  mocks.audit.mockClear();
  github.repos = { "100": [writable(7), writable(8)] };
  github.mintStatus = 201;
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
    ["a missing installation", { code: "good-code" }, "github_invalid"],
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

describe("GitHub App helpers", () => {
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
