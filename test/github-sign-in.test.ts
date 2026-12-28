import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Loaded here, once, so that their slow first import is not on the time of the first test.
import "better-auth";
import "better-auth/adapters/memory";
import "better-auth/plugins/one-time-token";
import { LINKED_PATH, LINK_REFUSED_PATH, linkErrorText } from "@/lib/auth/link-github";

// The real settings of src/lib/auth/server.ts, on a database in memory, with a GitHub made up here.
type Row = Record<string, unknown>;
const store = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));

vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  return { drizzleAdapter: () => memoryAdapter(store.tables) };
});
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/account/deletion", () => ({ beforeAccountDeletion: vi.fn() }));
vi.mock("@/lib/data/db-helpers", () => ({ deleteVerificationsOfUser: vi.fn() }));
vi.mock("@/lib/auth/password-reset", () => ({ RESET_LINK_SECONDS: 3600, sendPasswordReset: vi.fn() }));

const SITE = "https://nirlo.app";
const TOKEN = "gho_made_up_token";
const email = "ana@example.com";
const rows = (table: string): Row[] => store.tables[table];

type Address = { email: string; primary: boolean; verified: boolean };
let addresses: Address[];
let publicEmail: string | null;

function answerAsGithub(input: string | URL | Request) {
  const url = input instanceof Request ? input.url : String(input);
  if (url === "https://github.com/login/oauth/access_token") {
    return Response.json({ access_token: TOKEN, token_type: "bearer", scope: "read:user,user:email" });
  }
  if (url === "https://api.github.com/user") {
    return Response.json({ id: 42, login: "ana", name: "Ana", email: publicEmail, avatar_url: "https://avatars.example/42" });
  }
  if (url === "https://api.github.com/user/emails") return Response.json(addresses);
  throw new Error(`Unexpected request: ${url}`);
}

async function loadAuth() {
  vi.resetModules();
  return (await import("@/lib/auth/server")).auth;
}
type Auth = Awaited<ReturnType<typeof loadAuth>>;

function pressButton(auth: Auth) {
  return auth.handler(
    new Request(`${SITE}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: SITE },
      body: JSON.stringify({
        provider: "github",
        callbackURL: `${SITE}/agent`,
        errorCallbackURL: `${SITE}/login?provider=github&callbackUrl=%2Fagent`,
      }),
    }),
  );
}

/** The whole way, from the button to the page shown after GitHub. */
async function signInWithGithub(auth: Auth) {
  const started = await pressButton(auth);
  const { url } = (await started.json()) as { url: string };
  const cookie = started.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const state = new URL(url).searchParams.get("state");
  const back = await auth.handler(
    new Request(`${SITE}/api/auth/callback/github?code=abc&state=${state}`, { headers: { cookie } }),
  );
  return {
    githubUrl: new URL(url),
    page: new URL(back.headers.get("location")!, SITE),
    signedIn: back.headers.getSetCookie().some((value) => /session_token=[^;]/.test(value)),
    remembered: back.headers.getSetCookie().some((value) => /known_browser_\w+=[^;]/.test(value)),
  };
}

function addUser(emailVerified: boolean, providerId: string) {
  const now = new Date();
  rows("user").push({ id: "u1", name: "Ana", email, emailVerified, createdAt: now, updatedAt: now });
  rows("account").push({ id: "a1", userId: "u1", providerId, accountId: "g1", accessToken: "kept", createdAt: now, updatedAt: now });
}

beforeEach(() => {
  for (const table of ["user", "session", "account", "verification"]) store.tables[table] = [];
  addresses = [{ email, primary: true, verified: true }];
  publicEmail = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => answerAsGithub(input)));
  vi.stubEnv("BETTER_AUTH_SECRET", "k9Vw2Qm7Zx4Lr8Tn1Yb6Hc3Jd5Fg0PsAeUiOq");
  vi.stubEnv("BETTER_AUTH_URL", SITE);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("VERCEL_URL", "");
  vi.stubEnv("GOOGLE_CLIENT_ID", "id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  vi.stubEnv("GITHUB_LOGIN_CLIENT_ID", "github-id");
  vi.stubEnv("GITHUB_LOGIN_CLIENT_SECRET", "github-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GitHub sign-in", () => {
  it.each(["GITHUB_LOGIN_CLIENT_ID", "GITHUB_LOGIN_CLIENT_SECRET"])("is off without %s, and changes no setting", async (name) => {
    vi.stubEnv(name, " ");
    const auth = await loadAuth();
    expect(Object.keys(auth.options.socialProviders)).toEqual(["google"]);
    expect(auth.options.user).not.toHaveProperty("validateUserInfo");
    expect(auth.options.databaseHooks?.account).toBeUndefined();
    expect((await pressButton(auth)).ok).toBe(false);
  }, 20_000); // The first load of the auth settings can take over 5 s on a busy machine.

  it("asks GitHub for the identity only, and comes back to our address", async () => {
    const { githubUrl } = await signInWithGithub(await loadAuth());
    expect(githubUrl.origin + githubUrl.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(githubUrl.searchParams.get("prompt")).toBe("select_account");
    expect(githubUrl.searchParams.get("scope")).toBe("read:user user:email");
    expect(githubUrl.searchParams.get("redirect_uri")).toBe(`${SITE}/api/auth/callback/github`);
  });

  it("creates an account, finds it again, and never saves the access given by GitHub", async () => {
    const auth = await loadAuth();
    for (let visit = 0; visit < 2; visit += 1) {
      const { page, signedIn } = await signInWithGithub(auth);
      expect(page.pathname).toBe("/agent");
      expect(signedIn).toBe(true);
      expect(rows("user")).toHaveLength(1);
      expect(rows("user")[0]).toMatchObject({ email, emailVerified: true });
      expect(rows("account")).toHaveLength(1);
      expect(rows("account")[0]).toMatchObject({ providerId: "github", accountId: "42" });
      expect(JSON.stringify(store.tables)).not.toContain(TOKEN);
    }
  });

  it("creates nothing for an address that GitHub has not confirmed", async () => {
    addresses = [{ email, primary: true, verified: false }];
    const { page, signedIn } = await signInWithGithub(await loadAuth());
    expect(page.pathname).toBe("/login");
    expect(page.searchParams.get("error")).toBe("email_not_verified");
    expect(page.searchParams.get("callbackUrl")).toBe("/agent");
    expect(signedIn).toBe(false);
    expect([rows("user"), rows("account"), rows("session")]).toEqual([[], [], []]);
  });

  it("refuses a public address missing from the confirmed ones", async () => {
    publicEmail = email;
    addresses = [{ email: "other@example.com", primary: true, verified: true }];
    addUser(true, "google");
    expect((await signInWithGithub(await loadAuth())).page.searchParams.get("error")).toBe("account_not_linked");
    expect(rows("session")).toHaveLength(0);
  });

  it("joins the account of the same address when both sides have confirmed it", async () => {
    addUser(true, "google");
    const { signedIn, remembered } = await signInWithGithub(await loadAuth());
    expect(signedIn).toBe(true);
    expect(remembered).toBe(true);
    expect(rows("user")).toHaveLength(1);
    expect(rows("account").map((row) => [row.userId, row.providerId])).toEqual([["u1", "google"], ["u1", "github"]]);
    expect(rows("account")[0].accessToken).toBe("kept");
  });

  it.each([
    ["Nirlo has not confirmed the address", false, true],
    ["GitHub has not confirmed the address", true, false],
  ])("opens no existing account when %s", async (_case, here, atGithub) => {
    addUser(here, "credential");
    addresses = [{ email, primary: true, verified: atGithub }];
    const { page, signedIn } = await signInWithGithub(await loadAuth());
    expect(page.pathname).toBe("/login");
    expect(page.searchParams.get("error")).toBe("account_not_linked");
    expect(signedIn).toBe(false);
    expect(rows("account")).toHaveLength(1);
    expect(rows("session")).toHaveLength(0);
  });

  describe("linked from the settings", () => {
    /** Signs up with a password (address not confirmed here), then links GitHub from the settings. */
    async function linkGithub({ signedIn = true } = {}) {
      const auth = await loadAuth();
      const signUp = await auth.api.signUpEmail({ body: { email, name: "Ana", password: "a-password" }, asResponse: true });
      const cookies = (response: Response) => response.headers.getSetCookie().map((value) => value.split(";")[0]);
      const session = signedIn ? cookies(signUp) : [];
      const started = await auth.handler(
        new Request(`${SITE}/api/auth/link-social`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: SITE, cookie: session.join("; ") },
          body: JSON.stringify({
            provider: "github",
            callbackURL: `${SITE}${LINKED_PATH}`,
            errorCallbackURL: `${SITE}${LINK_REFUSED_PATH}`,
          }),
        }),
      );
      if (!started.ok) return { auth, status: started.status, page: null };
      const { url } = (await started.json()) as { url: string };
      const back = await auth.handler(
        new Request(`${SITE}/api/auth/callback/github?code=abc&state=${new URL(url).searchParams.get("state")}`, {
          headers: { cookie: [...session, ...cookies(started)].join("; ") },
        }),
      );
      return { auth, status: started.status, page: new URL(back.headers.get("location")!, SITE) };
    }
    const providers = () => rows("account").map((row) => row.providerId);

    it("then signs in to the same account, and saves no access", async () => {
      const { auth, page } = await linkGithub();
      expect(page!.href).toBe(`${SITE}${LINKED_PATH}`);
      expect(providers()).toEqual(["credential", "github"]);
      expect((await signInWithGithub(auth)).signedIn).toBe(true);
      expect(rows("user")).toHaveLength(1);
      expect(JSON.stringify(store.tables)).not.toContain(TOKEN);
    });

    it.each([
      ["another address", { email: "other@example.com", primary: true, verified: true }, /^This GitHub account uses another/],
      ["an address GitHub has not confirmed", { email, primary: true, verified: false }, /confirmed on GitHub/],
    ])("refuses %s, and says why in the settings", async (_case, address, text) => {
      addresses = [address];
      const { page } = await linkGithub();
      expect(page!.pathname + page!.hash).toBe("/settings#account");
      expect(linkErrorText(Object.fromEntries(page!.searchParams))).toMatch(text);
      expect(providers()).toEqual(["credential"]);
    });

    it("refuses a GitHub account that belongs to someone else", async () => {
      const now = new Date();
      rows("user").push({ id: "u2", name: "Bo", email: "bo@example.com", emailVerified: true, createdAt: now, updatedAt: now });
      rows("account").push({ id: "a2", userId: "u2", providerId: "github", accountId: "42", createdAt: now, updatedAt: now });
      const { page } = await linkGithub();
      expect(linkErrorText(Object.fromEntries(page!.searchParams))).toMatch(/another Nirlo account/);
      expect(rows("account").find((row) => row.providerId === "github")!.userId).toBe("u2");
    });

    it("needs a session", async () => {
      expect((await linkGithub({ signedIn: false })).status).toBe(401);
      expect(providers()).toEqual(["credential"]);
    });
  });

  it("leaves the sign-up with an email address and a password as it is", async () => {
    const auth = await loadAuth();
    await auth.api.signUpEmail({ body: { email, name: "Ana", password: "a-password" } });
    expect((await auth.api.signInEmail({ body: { email, password: "a-password" } })).user.email).toBe(email);
  });
});
