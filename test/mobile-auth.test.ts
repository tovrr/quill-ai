import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  MOBILE_AUTH_LAUNCH_HANDLED_KEY,
  MOBILE_AUTH_MAX_AGE_SECONDS,
  MOBILE_AUTH_PENDING_KEY,
  MOBILE_AUTH_STATE_COOKIE,
  MOBILE_APP_LINK_PATH,
  buildMobileAppLinkPath,
  buildMobileAuthCallback,
  decodeStateCookie,
  encodeStateCookie,
  isValidMobileAuthState,
  parseMobileAuthCallback,
  readPendingMobileSignIn,
  sanitizeReturnPath,
} from "@/lib/mobile-auth";
import { MOBILE_AUTH_CODE_TTL_MS, openMobileAuthCode, pkceChallenge, sealMobileAuthCode } from "@/lib/mobile-auth-seal";

const signInSocial = vi.fn();
const generateOneTimeToken = vi.fn();
const verifyOneTimeToken = vi.fn();
const getSession = vi.fn();
vi.mock("@/lib/auth/server", () => ({
  auth: {
    api: {
      getSession: (...a: unknown[]) => getSession(...a),
      signInSocial: (...a: unknown[]) => signInSocial(...a),
      generateOneTimeToken: (...a: unknown[]) => generateOneTimeToken(...a),
      verifyOneTimeToken: (...a: unknown[]) => verifyOneTimeToken(...a),
    },
  },
}));

const STATE = "s".repeat(43);
const VERIFIER = "v".repeat(43);
const CHALLENGE = pkceChallenge(VERIFIER);
const OTT = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const CODE = "C0dE".repeat(10);

beforeAll(() => {
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-for-mobile-auth");
});

describe("parseMobileAuthCallback (deep link checks)", () => {
  const good = buildMobileAuthCallback({ state: STATE, code: CODE });

  it("accepts our exact link with the kept state", () => {
    expect(good).toBe(`app.nirlo://auth/callback?state=${STATE}&code=${CODE}`);
    expect(parseMobileAuthCallback(good, STATE)).toEqual({ ok: true, code: CODE });
  });

  it.each([
    ["another site", `https://evil.example/callback?state=${STATE}&code=${CODE}`],
    ["our domain over https", `https://quill-ai-xi.vercel.app/auth/callback?state=${STATE}&code=${CODE}`],
    ["our new domain over https", `https://nirlo.app/auth/callback?state=${STATE}&code=${CODE}`],
    ["another scheme", `evil.app://auth/callback?state=${STATE}&code=${CODE}`],
    ["another host", `app.nirlo://evil/callback?state=${STATE}&code=${CODE}`],
    ["another path", `app.nirlo://auth/other?state=${STATE}&code=${CODE}`],
    ["user info", `app.nirlo://x@auth/callback?state=${STATE}&code=${CODE}`],
    ["not a URL", "not a url"],
  ])("refuses a link from %s", (_label, url) => {
    expect(parseMobileAuthCallback(url, STATE)).toEqual({ ok: false, reason: "not-our-link" });
  });

  describe("the App Link on the app's own origin", () => {
    const appLink = `https://nirlo.app${buildMobileAppLinkPath({ state: STATE, code: CODE })}`;

    it("accepts it with the kept state", () => {
      expect(appLink).toBe(`https://nirlo.app/app/auth/callback?state=${STATE}&code=${CODE}`);
      expect(parseMobileAuthCallback(appLink, STATE, "https://nirlo.app")).toEqual({ ok: true, code: CODE });
    });

    it.each([
      ["no app origin given", appLink, undefined],
      ["another host", `https://evil.example${MOBILE_APP_LINK_PATH}?state=${STATE}&code=${CODE}`, "https://nirlo.app"],
      ["a subdomain", `https://evil.nirlo.app${MOBILE_APP_LINK_PATH}?state=${STATE}&code=${CODE}`, "https://nirlo.app"],
      ["a lookalike host", `https://nirlo.app.evil.example${MOBILE_APP_LINK_PATH}?state=${STATE}&code=${CODE}`, "https://nirlo.app"],
      ["plain http", `http://nirlo.app${MOBILE_APP_LINK_PATH}?state=${STATE}&code=${CODE}`, "https://nirlo.app"],
      ["another port", `https://nirlo.app:8443${MOBILE_APP_LINK_PATH}?state=${STATE}&code=${CODE}`, "https://nirlo.app"],
      ["another path", `https://nirlo.app/auth/callback?state=${STATE}&code=${CODE}`, "https://nirlo.app"],
      ["a longer path", `https://nirlo.app${MOBILE_APP_LINK_PATH}/x?state=${STATE}&code=${CODE}`, "https://nirlo.app"],
      ["user info", `https://x@nirlo.app${MOBILE_APP_LINK_PATH}?state=${STATE}&code=${CODE}`, "https://nirlo.app"],
      ["an http app origin", `http://nirlo.app${MOBILE_APP_LINK_PATH}?state=${STATE}&code=${CODE}`, "http://nirlo.app"],
    ])("refuses it with %s", (_label, url, origin) => {
      expect(parseMobileAuthCallback(url, STATE, origin)).toEqual({ ok: false, reason: "not-our-link" });
    });

    it("still checks the state", () => {
      expect(parseMobileAuthCallback(appLink, "t".repeat(43), "https://nirlo.app")).toEqual({
        ok: false,
        reason: "state-mismatch",
      });
      expect(parseMobileAuthCallback(appLink, null, "https://nirlo.app")).toEqual({
        ok: false,
        reason: "no-pending-sign-in",
      });
    });
  });

  it("refuses our link when the app started no sign-in", () => {
    expect(parseMobileAuthCallback(good, null)).toEqual({ ok: false, reason: "no-pending-sign-in" });
  });

  it("refuses a different, missing or repeated state", () => {
    const other = "t".repeat(43);
    expect(parseMobileAuthCallback(good, other)).toEqual({ ok: false, reason: "state-mismatch" });
    expect(parseMobileAuthCallback(`app.nirlo://auth/callback?code=${CODE}`, STATE)).toEqual({
      ok: false,
      reason: "state-mismatch",
    });
    expect(
      parseMobileAuthCallback(`app.nirlo://auth/callback?state=${other}&state=${STATE}&code=${CODE}`, STATE),
    ).toEqual({ ok: false, reason: "state-mismatch" });
  });

  it("reports a failed Google sign-in and refuses a bad code", () => {
    expect(parseMobileAuthCallback(buildMobileAuthCallback({ state: STATE, error: "google" }), STATE)).toEqual({
      ok: false,
      reason: "sign-in-failed",
    });
    expect(parseMobileAuthCallback(`app.nirlo://auth/callback?state=${STATE}&code=a<b`, STATE)).toEqual({
      ok: false,
      reason: "bad-code",
    });
    expect(parseMobileAuthCallback(`app.nirlo://auth/callback?state=${STATE}`, STATE)).toEqual({
      ok: false,
      reason: "bad-code",
    });
  });
});

describe("pending sign-in kept by the app", () => {
  const now = 1_800_000_000_000;

  it("validates the state format", () => {
    expect(isValidMobileAuthState(STATE)).toBe(true);
    expect(isValidMobileAuthState("short")).toBe(false);
    expect(isValidMobileAuthState(`${STATE}<`)).toBe(false);
    expect(isValidMobileAuthState(undefined)).toBe(false);
  });

  it("expires after the sign-in window and rejects junk", () => {
    const raw = (createdAt: number, extra: Record<string, unknown> = {}) =>
      JSON.stringify({ state: STATE, verifier: VERIFIER, returnPath: "/agent", createdAt, ...extra });
    expect(readPendingMobileSignIn(raw(now - 1000), now)).toEqual({
      provider: "google",
      state: STATE,
      verifier: VERIFIER,
      returnPath: "/agent",
      createdAt: now - 1000,
    });
    expect(readPendingMobileSignIn(raw(now - MOBILE_AUTH_MAX_AGE_SECONDS * 1000 - 1), now)).toBeNull();
    expect(readPendingMobileSignIn(raw(now + 60_000), now)).toBeNull();
    expect(readPendingMobileSignIn(raw(now, { verifier: "short" }), now)).toBeNull();
    expect(readPendingMobileSignIn("{", now)).toBeNull();
    expect(readPendingMobileSignIn(null, now)).toBeNull();
  });

  it("only returns to a same-origin path", () => {
    expect(sanitizeReturnPath("/agent?chat=1")).toBe("/agent?chat=1");
    for (const bad of [
      "//evil.example",
      "https://evil.example",
      "/\\evil.example",
      // /login?callbackUrl=/%09/evil.example decodes to this; a browser drops the tab.
      "/\t/evil.example",
      "/\n/evil.example",
      "/\u007f/evil.example",
      "/login",
      "/login?x=1",
      "agent",
      42,
    ]) {
      expect(sanitizeReturnPath(bad)).toBe("/agent");
    }
  });

  it("keeps state and challenge together in the browser cookie", () => {
    expect(decodeStateCookie(encodeStateCookie(STATE, CHALLENGE))).toEqual({ state: STATE, challenge: CHALLENGE });
    expect(decodeStateCookie(STATE)).toBeNull();
    expect(decodeStateCookie(`${STATE}.${CHALLENGE}.x`)).toBeNull();
    expect(decodeStateCookie(undefined)).toBeNull();
  });
});

describe("sealed sign-in code (PKCE-style)", () => {
  it("gives the one-time token back only with the right verifier", () => {
    const code = sealMobileAuthCode(OTT, CHALLENGE);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(code).not.toContain(OTT);
    expect(openMobileAuthCode(code, VERIFIER)).toBe(OTT);
    expect(openMobileAuthCode(code, "w".repeat(43))).toBeNull();
  });

  it("refuses an expired, altered or forged code", () => {
    const now = 1_800_000_000_000;
    const code = sealMobileAuthCode(OTT, CHALLENGE, now);
    expect(openMobileAuthCode(code, VERIFIER, now + MOBILE_AUTH_CODE_TTL_MS + 1)).toBeNull();
    const altered = `${code.slice(0, -2)}${code.endsWith("AA") ? "BB" : "AA"}`;
    expect(openMobileAuthCode(altered, VERIFIER, now)).toBeNull();
    expect(openMobileAuthCode(CODE, VERIFIER, now)).toBeNull();
  });
});

describe("GET /api/mobile/auth/start", () => {
  beforeEach(() => {
    signInSocial.mockReset();
  });

  const start = (query: string) => new NextRequest(`https://quill.test/api/mobile/auth/start${query}`);

  it("refuses a missing or malformed state or challenge without starting Google sign-in", async () => {
    const { GET } = await import("@/app/api/mobile/auth/start/route");
    for (const q of [
      "",
      `?state=short&challenge=${CHALLENGE}`,
      `?state=${STATE}%3Cscript&challenge=${CHALLENGE}`,
      `?state=${STATE}`,
      `?state=${STATE}&challenge=short`,
    ]) {
      const res = await GET(start(q));
      expect(res.status).toBe(400);
    }
    expect(signInSocial).not.toHaveBeenCalled();
  });

  it("starts Google sign-in in the browser and keeps state and challenge in a short cookie", async () => {
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("set-cookie", "better-auth.state=abc; Path=/; HttpOnly");
    signInSocial.mockResolvedValue(
      new Response(JSON.stringify({ url: "https://accounts.google.com/o/oauth2/auth?x=1", redirect: false }), {
        status: 200,
        headers,
      }),
    );
    const { GET } = await import("@/app/api/mobile/auth/start/route");
    const res = await GET(start(`?state=${STATE}&challenge=${CHALLENGE}`));

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://accounts.google.com/o/oauth2/auth?x=1");
    const cookies = res.headers.getSetCookie().join("\n");
    expect(cookies).toContain("better-auth.state=abc");
    expect(cookies).toContain(`${MOBILE_AUTH_STATE_COOKIE}=${STATE}.${CHALLENGE};`);
    expect(cookies).toMatch(/Path=\/api\/mobile\/auth/);
    expect(cookies).toMatch(/HttpOnly/i);
    expect(cookies).toMatch(/Max-Age=600/i);
    const body = signInSocial.mock.calls[0][0].body;
    expect(body).toMatchObject({ provider: "google", callbackURL: "/api/mobile/auth/finish", disableRedirect: true });
  });

  it("starts GitHub sign-in only when it is set up, and no other provider", async () => {
    const { GET } = await import("@/app/api/mobile/auth/start/route");
    const query = `?state=${STATE}&challenge=${CHALLENGE}&provider=`;
    expect((await GET(start(`${query}github`))).status).toBe(400);
    vi.stubEnv("GITHUB_LOGIN_CLIENT_ID", "id");
    vi.stubEnv("GITHUB_LOGIN_CLIENT_SECRET", "secret");
    expect((await GET(start(`${query}apple`))).status).toBe(400);
    expect(signInSocial).not.toHaveBeenCalled();
    signInSocial.mockResolvedValue(new Response(JSON.stringify({ url: "https://github.com/login/oauth/authorize?x=1" })));
    expect((await GET(start(`${query}github`))).headers.get("location")).toBe("https://github.com/login/oauth/authorize?x=1");
    expect(signInSocial.mock.calls[0][0].body.provider).toBe("github");
    vi.stubEnv("GITHUB_LOGIN_CLIENT_ID", "");
    vi.stubEnv("GITHUB_LOGIN_CLIENT_SECRET", "");
  });

  it("does not redirect anywhere but https", async () => {
    signInSocial.mockResolvedValue(new Response(JSON.stringify({ url: "javascript:alert(1)" }), { status: 200 }));
    const { GET } = await import("@/app/api/mobile/auth/start/route");
    const res = await GET(start(`?state=${STATE}&challenge=${CHALLENGE}`));
    expect(res.status).toBe(502);
  });
});

describe("GET /api/mobile/auth/finish", () => {
  beforeEach(() => {
    generateOneTimeToken.mockReset();
    getSession.mockReset();
    // The session Google sign-in just created.
    getSession.mockResolvedValue({ session: { createdAt: new Date(Date.now() - 5_000) } });
  });

  const request = (query = "", cookie: string | null = encodeStateCookie(STATE, CHALLENGE)) =>
    new NextRequest(`https://quill.test/api/mobile/auth/finish${query}`, {
      headers: cookie ? { cookie: `${MOBILE_AUTH_STATE_COOKIE}=${cookie}` } : {},
    });

  it("refuses without a valid state cookie and mints no token", async () => {
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    for (const cookie of [null, STATE]) {
      const res = await GET(request("", cookie));
      expect(res.status).toBe(400);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.text()).not.toContain("/app/auth/callback");
    }
    expect(generateOneTimeToken).not.toHaveBeenCalled();
  });

  // finish redirects to the App Link with a relative Location (same host as the request).
  const location = (res: Response) => res.headers.get("location") ?? "";

  it("redirects to the App Link with a sealed code, never the one-time token", async () => {
    generateOneTimeToken.mockResolvedValue({ token: OTT });
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    const res = await GET(request());
    expect(res.status).toBe(303);
    const loc = location(res);
    expect(loc.startsWith(`${MOBILE_APP_LINK_PATH}?`)).toBe(true);
    expect(loc).not.toContain(OTT);
    const parsed = parseMobileAuthCallback(new URL(loc, "https://quill.test").href, STATE, "https://quill.test");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(openMobileAuthCode(parsed.code, VERIFIER)).toBe(OTT);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.getSetCookie().join("\n")).toMatch(new RegExp(`${MOBILE_AUTH_STATE_COOKIE}=;.*Max-Age=0`));
  });

  it("returns an error to the app when Google failed or there is no session", async () => {
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    const failed = location(await GET(request("?error=access_denied")));
    expect(failed).toContain("error=google");
    expect(failed).not.toContain("code=");
    expect(generateOneTimeToken).not.toHaveBeenCalled();

    generateOneTimeToken.mockResolvedValue({});
    const noSession = location(await GET(request()));
    expect(noSession).toContain("error=no_session");
    expect(noSession).not.toContain("code=");
  });

  it.each([
    ["account_not_linked", "account_not_linked"],
    ["email_not_verified", "email_not_verified"],
    ["email_not_found", "email_not_verified"],
    ["anything", "google"],
  ])("tells the app why the sign-in was refused: %s", async (error, sent) => {
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    const loc = location(await GET(request(`?error=${error}`)));
    expect(new URL(loc, "https://quill.test").searchParams.get("error")).toBe(sent);
  });

  it("does not hand over a session that Chrome already had before this sign-in", async () => {
    generateOneTimeToken.mockResolvedValue({ token: OTT });
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    for (const session of [
      { session: { createdAt: new Date(Date.now() - (MOBILE_AUTH_MAX_AGE_SECONDS + 60) * 1000) } },
      null,
    ]) {
      getSession.mockResolvedValue(session);
      const loc = location(await GET(request()));
      expect(loc).toContain("error=no_session");
      expect(loc).not.toContain("code=");
    }
    expect(generateOneTimeToken).not.toHaveBeenCalled();
  });

  it("returns an error to the app when issuing the token fails", async () => {
    generateOneTimeToken.mockRejectedValue(new Error("UNAUTHORIZED"));
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    const loc = location(await GET(request()));
    expect(loc).toContain("error=no_session");
    expect(loc).not.toContain("code=");
  });
});

describe("GET /app/auth/callback (App Link reached in the browser)", () => {
  const request = (query: string) => new NextRequest(`https://quill.test${MOBILE_APP_LINK_PATH}${query}`);
  const refreshTarget = (html: string) =>
    (html.match(/content="0;url=([^"]+)"/)?.[1] ?? "").replace(/&#38;/g, "&");

  it("passes state and code on through the custom scheme, without script", async () => {
    const { GET } = await import("@/app/app/auth/callback/route");
    const res = GET(request(`?state=${STATE}&code=${CODE}`));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain("<script");
    const target = refreshTarget(html);
    expect(target).toBe(buildMobileAuthCallback({ state: STATE, code: CODE }));
    expect(html).toContain(`href="${target.replace(/&/g, "&#38;")}"`);
    expect(parseMobileAuthCallback(target, STATE)).toEqual({ ok: true, code: CODE });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("passes on a known error, and only the expected parameters", async () => {
    const { GET } = await import("@/app/app/auth/callback/route");
    const html = await GET(request(`?state=${STATE}&error=google&next=https://evil.example`)).text();
    expect(refreshTarget(html)).toBe(buildMobileAuthCallback({ state: STATE, error: "google" }));
    expect(html).not.toContain("evil.example");
  });

  it.each([
    ["no state", `?code=${CODE}`],
    ["a bad state", `?state=short&code=${CODE}`],
    ["two states", `?state=${STATE}&state=${STATE}&code=${CODE}`],
    ["a bad code", `?state=${STATE}&code=a"><b>`],
    ["code and error", `?state=${STATE}&code=${CODE}&error=google`],
    ["an unknown error", `?state=${STATE}&error=<script>`],
    ["nothing", ""],
  ])("refuses %s and links nowhere", async (_label, query) => {
    const { GET } = await import("@/app/app/auth/callback/route");
    const res = GET(request(query));
    const html = await res.text();
    expect(res.status).toBe(400);
    expect(html).not.toContain("app.nirlo://");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('"><b>');
  });
});

describe("POST /api/mobile/auth/exchange", () => {
  beforeEach(() => {
    verifyOneTimeToken.mockReset();
  });

  const SAME_ORIGIN = {
    "content-type": "application/json",
    origin: "https://quill.test",
    "sec-fetch-site": "same-origin",
  };
  const exchange = (body: unknown, headers: Record<string, string> = SAME_ORIGIN) =>
    new NextRequest("https://quill.test/api/mobile/auth/exchange", {
      method: "POST",
      headers: { host: "quill.test", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("signs the app in when the verifier matches the sealed challenge", async () => {
    const headers = new Headers();
    headers.append("set-cookie", "better-auth.session_token=xyz; Path=/; HttpOnly");
    verifyOneTimeToken.mockResolvedValue(new Response("{}", { status: 200, headers }));
    const { POST } = await import("@/app/api/mobile/auth/exchange/route");
    const res = await POST(exchange({ code: sealMobileAuthCode(OTT, CHALLENGE), verifier: VERIFIER }));
    expect(res.status).toBe(200);
    expect(verifyOneTimeToken.mock.calls[0][0].body).toEqual({ token: OTT });
    expect(res.headers.getSetCookie().join("\n")).toContain("better-auth.session_token=xyz");
  });

  it("refuses a caught code without the app's verifier, and junk, without using the token", async () => {
    const { POST } = await import("@/app/api/mobile/auth/exchange/route");
    const code = sealMobileAuthCode(OTT, CHALLENGE);
    for (const body of [
      { code, verifier: "w".repeat(43) },
      { code },
      { code: CODE, verifier: VERIFIER },
      { code: "a<b", verifier: VERIFIER },
      "not json",
    ]) {
      const res = await POST(exchange(body));
      expect(res.status).toBe(400);
    }
    expect(verifyOneTimeToken).not.toHaveBeenCalled();
  });

  it("refuses a cross-site form or any request not from our own page (login CSRF)", async () => {
    const { POST } = await import("@/app/api/mobile/auth/exchange/route");
    const body = { code: sealMobileAuthCode(OTT, CHALLENGE), verifier: VERIFIER };
    for (const headers of [
      // <form enctype="text/plain"> auto-submitted from another site.
      { "content-type": "text/plain", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      // Same JSON body, but from another site.
      { "content-type": "application/json", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      { "content-type": "application/json", origin: "https://evil.example" },
      // text/plain even from our own origin.
      { "content-type": "text/plain", origin: "https://quill.test", "sec-fetch-site": "same-origin" },
      // No Origin header at all.
      { "content-type": "application/json" },
      // A sibling subdomain.
      { "content-type": "application/json", origin: "https://evil.quill.test", "sec-fetch-site": "same-site" },
    ]) {
      const res = await POST(exchange(body, headers));
      expect(res.status).toBe(403);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect(verifyOneTimeToken).not.toHaveBeenCalled();
  });

  it("works on nirlo.app and on the old Vercel host, but not across them", async () => {
    const { POST } = await import("@/app/api/mobile/auth/exchange/route");
    const body = JSON.stringify({ code: sealMobileAuthCode(OTT, CHALLENGE), verifier: VERIFIER });
    const at = (host: string, origin: string) =>
      new NextRequest(`https://${host}/api/mobile/auth/exchange`, {
        method: "POST",
        headers: { host, origin, "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body,
      });
    for (const host of ["nirlo.app", "quill-ai-xi.vercel.app"]) {
      verifyOneTimeToken.mockResolvedValueOnce(new Response("{}", { status: 200 }));
      expect((await POST(at(host, `https://${host}`))).status).toBe(200);
    }
    // A page on the old host cannot trade a code against the new one, and the reverse.
    expect((await POST(at("nirlo.app", "https://quill-ai-xi.vercel.app"))).status).toBe(403);
    expect((await POST(at("quill-ai-xi.vercel.app", "https://nirlo.app"))).status).toBe(403);
  });

  it("refuses when the one-time token is already used", async () => {
    verifyOneTimeToken.mockResolvedValue(new Response("{}", { status: 400 }));
    const { POST } = await import("@/app/api/mobile/auth/exchange/route");
    const res = await POST(exchange({ code: sealMobileAuthCode(OTT, CHALLENGE), verifier: VERIFIER }));
    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("app side (mobile-auth-client)", () => {
  type Listener = (data: { url: string }) => void;
  let store: Map<string, string>;
  let session: Map<string, string>;
  let appUrlListener: Listener | undefined;
  let launchUrl: string | undefined;
  const opened: string[] = [];
  const fetchMock = vi.fn();

  const storage = (map: Map<string, string>) => ({
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });

  beforeEach(() => {
    store = new Map();
    session = new Map();
    appUrlListener = undefined;
    launchUrl = undefined;
    opened.length = 0;
    fetchMock.mockReset();
    vi.stubGlobal("localStorage", storage(store));
    vi.stubGlobal("sessionStorage", storage(session));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", {
      location: { origin: "https://quill.test" },
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        Plugins: {
          QuillBrowser: { open: async ({ url }: { url: string }) => void opened.push(url) },
          App: {
            addListener: async (_event: string, cb: Listener) => {
              appUrlListener = cb;
              return { remove: async () => {} };
            },
            getLaunchUrl: async () => (launchUrl ? { url: launchUrl } : undefined),
          },
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const flush = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const keepPending = (returnPath = "/agent?chat=1") =>
    store.set(
      MOBILE_AUTH_PENDING_KEY,
      JSON.stringify({ state: STATE, verifier: VERIFIER, returnPath, createdAt: Date.now() }),
    );
  const goodLink = () => buildMobileAuthCallback({ state: STATE, code: sealMobileAuthCode(OTT, CHALLENGE) });

  it("opens the browser with the state and the verifier's challenge, and keeps both", async () => {
    const { startNativeSignIn } = await import("@/lib/mobile-auth-client");
    await startNativeSignIn("google", "/agent?chat=1");
    const kept = JSON.parse(store.get(MOBILE_AUTH_PENDING_KEY) ?? "{}");
    const url = new URL(opened[0]);
    expect(url.origin + url.pathname).toBe("https://quill.test/api/mobile/auth/start");
    expect(url.searchParams.get("state")).toBe(kept.state);
    expect(url.searchParams.get("challenge")).toBe(pkceChallenge(kept.verifier));
    expect(url.searchParams.has("verifier")).toBe(false);
    expect(kept.returnPath).toBe("/agent?chat=1");
  });

  it("accepts the App Link on the app's own origin like the custom-scheme link", async () => {
    keepPending();
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const { completeNativeSignIn } = await import("@/lib/mobile-auth-client");
    const link = `https://quill.test${buildMobileAppLinkPath({ state: STATE, code: sealMobileAuthCode(OTT, CHALLENGE) })}`;
    expect(await completeNativeSignIn(link)).toEqual({ kind: "signed-in", returnPath: "/agent?chat=1" });
  });

  it("ignores the App Link path on another origin and keeps the sign-in pending", async () => {
    keepPending();
    const { completeNativeSignIn } = await import("@/lib/mobile-auth-client");
    const link = `https://evil.example${buildMobileAppLinkPath({ state: STATE, code: CODE })}`;
    expect(await completeNativeSignIn(link)).toEqual({ kind: "ignored" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.get(MOBILE_AUTH_PENDING_KEY)).toBeTruthy();
  });

  it("trades a good link with the verifier, then forgets the pending sign-in", async () => {
    keepPending();
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const { completeNativeSignIn } = await import("@/lib/mobile-auth-client");
    const outcome = await completeNativeSignIn(goodLink());
    expect(outcome).toEqual({ kind: "signed-in", returnPath: "/agent?chat=1" });
    const [path, init] = fetchMock.mock.calls[0];
    expect(path).toBe("/api/mobile/auth/exchange");
    expect(JSON.parse(init.body).verifier).toBe(VERIFIER);
    expect(store.has(MOBILE_AUTH_PENDING_KEY)).toBe(false);
  });

  it("ignores an old, replayed or foreign link and keeps a sign-in in progress", async () => {
    const { completeNativeSignIn } = await import("@/lib/mobile-auth-client");
    // Replay after use: nothing pending any more.
    expect(await completeNativeSignIn(goodLink())).toEqual({ kind: "ignored" });
    keepPending();
    // Link for another sign-in, and a link that is not ours.
    const other = buildMobileAuthCallback({ state: "t".repeat(43), code: CODE });
    expect(await completeNativeSignIn(other)).toEqual({ kind: "ignored" });
    expect(await completeNativeSignIn("https://evil.example/x")).toEqual({ kind: "ignored" });
    expect(store.has(MOBILE_AUTH_PENDING_KEY)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a failed sign-in or a refused exchange for our pending sign-in", async () => {
    const { completeNativeSignIn } = await import("@/lib/mobile-auth-client");
    keepPending();
    expect(await completeNativeSignIn(buildMobileAuthCallback({ state: STATE, error: "google" }))).toEqual({
      kind: "failed",
      provider: "google",
      returnPath: "/agent?chat=1",
      reason: "sign-in-failed",
    });
    expect(store.has(MOBILE_AUTH_PENDING_KEY)).toBe(false);
    keepPending();
    fetchMock.mockResolvedValue(new Response("{}", { status: 400 }));
    expect(await completeNativeSignIn(goodLink())).toEqual({
      kind: "failed",
      provider: "google",
      returnPath: "/agent?chat=1",
      reason: "exchange-failed",
    });
  });

  it("keeps the provider and the page wanted, to explain a refusal of GitHub", async () => {
    const { startNativeSignIn, completeNativeSignIn } = await import("@/lib/mobile-auth-client");
    await startNativeSignIn("github", "/agent?chat=1");
    const sent = new URL(opened[0]).searchParams;
    expect(sent.get("provider")).toBe("github");
    const link = buildMobileAuthCallback({ state: sent.get("state")!, error: "account_not_linked" });
    expect(await completeNativeSignIn(link)).toEqual({
      kind: "failed",
      provider: "github",
      returnPath: "/agent?chat=1",
      reason: "account_not_linked",
    });
  });

  it("loads the next page in full, so that an open /login shows a refusal, even the same one twice", async () => {
    const { openAfterNativeSignIn } = await import("@/lib/mobile-auth-client");
    const assign = vi.fn();
    const returnPath = "/agent?chat=1";
    const refused = { kind: "failed", provider: "github", returnPath, reason: "account_not_linked" } as const;
    openAfterNativeSignIn(refused, { assign });
    openAfterNativeSignIn(refused, { assign });
    openAfterNativeSignIn({ ...refused, provider: "google", reason: "sign-in-failed" }, { assign });
    openAfterNativeSignIn({ kind: "signed-in", returnPath }, { assign });
    const github = "/login?provider=github&callbackUrl=%2Fagent%3Fchat%3D1&error=account_not_linked";
    expect(assign.mock.calls.flat()).toEqual([github, github, "/login?error=google_app", returnPath]);
  });

  it("handles the launch link once, so a reload after sign-in does not replay it", async () => {
    keepPending();
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    launchUrl = goodLink();
    const { listenForNativeSignIn } = await import("@/lib/mobile-auth-client");
    const outcomes: unknown[] = [];
    const stop = listenForNativeSignIn((o) => outcomes.push(o));
    await flush();
    stop();
    expect(outcomes).toEqual([{ kind: "signed-in", returnPath: "/agent?chat=1" }]);
    expect(session.get(MOBILE_AUTH_LAUNCH_HANDLED_KEY)).toBe(launchUrl);

    // Full page load after window.location.assign: same launch URL, listener mounted again.
    const again: unknown[] = [];
    const stopAgain = listenForNativeSignIn((o) => again.push(o));
    await flush();
    stopAgain();
    expect(again).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("passes a deep link received while running to the page, and ignores the used one", async () => {
    keepPending();
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const { listenForNativeSignIn } = await import("@/lib/mobile-auth-client");
    const outcomes: unknown[] = [];
    const stop = listenForNativeSignIn((o) => outcomes.push(o));
    await flush();
    const link = goodLink();
    appUrlListener?.({ url: link });
    await flush();
    // The used return page opened again from Chrome: nothing happens.
    appUrlListener?.({ url: link });
    await flush();
    stop();
    expect(outcomes).toEqual([{ kind: "signed-in", returnPath: "/agent?chat=1" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("never throws when the native bridge returns plain values or fails (real phone behaviour)", async () => {
    keepPending();
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const link = goodLink();
    const removed: string[] = [];
    const cap = (window as unknown as { Capacitor: { Plugins: Record<string, unknown> } }).Capacitor;
    // On a real phone, addListener hands back the handle itself, not a Promise.
    cap.Plugins.App = {
      addListener: (_event: string, cb: Listener) => {
        appUrlListener = cb;
        return { remove: () => void removed.push("x") };
      },
      getLaunchUrl: () => undefined,
    };
    const { listenForNativeSignIn } = await import("@/lib/mobile-auth-client");
    const outcomes: unknown[] = [];
    let stop: () => void = () => {};
    expect(() => {
      stop = listenForNativeSignIn((o) => outcomes.push(o));
    }).not.toThrow();
    await flush();
    appUrlListener?.({ url: link });
    await flush();
    stop();
    await flush();
    expect(outcomes).toEqual([{ kind: "signed-in", returnPath: "/agent?chat=1" }]);
    expect(removed).toEqual(["x"]);

    // A bridge whose calls throw synchronously: sign-in is off, the page keeps working.
    cap.Plugins.App = {
      addListener: () => {
        throw new Error("not implemented");
      },
      getLaunchUrl: () => {
        throw new Error("not implemented");
      },
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const none: unknown[] = [];
    expect(() => listenForNativeSignIn((o) => none.push(o))()).not.toThrow();
    await flush();
    expect(none).toEqual([]);
    // Both failures are logged, so the next breakage shows in the WebView console.
    const steps = warn.mock.calls.map((call) => String(call[0]));
    expect(steps).toEqual(
      expect.arrayContaining([
        "[quill-app] native sign-in: appUrlOpen listener failed",
        "[quill-app] native sign-in: launch URL failed",
      ]),
    );
    warn.mockRestore();
  });
});
