import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  MOBILE_AUTH_MAX_AGE_SECONDS,
  MOBILE_AUTH_STATE_COOKIE,
  buildMobileAuthCallback,
  isValidMobileAuthState,
  parseMobileAuthCallback,
  readPendingMobileSignIn,
  sanitizeReturnPath,
} from "@/lib/mobile-auth";

const signInSocial = vi.fn();
const generateOneTimeToken = vi.fn();
vi.mock("@/lib/auth/server", () => ({
  auth: {
    api: {
      signInSocial: (...a: unknown[]) => signInSocial(...a),
      generateOneTimeToken: (...a: unknown[]) => generateOneTimeToken(...a),
    },
  },
}));

const STATE = "s".repeat(43);
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";

describe("parseMobileAuthCallback (deep link checks)", () => {
  const good = buildMobileAuthCallback({ state: STATE, token: TOKEN });

  it("accepts our exact link with the kept state", () => {
    expect(good).toBe(`ai.quill.app://auth/callback?state=${STATE}&token=${TOKEN}`);
    expect(parseMobileAuthCallback(good, STATE)).toEqual({ ok: true, token: TOKEN });
  });

  it.each([
    ["another site", `https://evil.example/callback?state=${STATE}&token=${TOKEN}`],
    ["our domain over https", `https://quill-ai-xi.vercel.app/auth/callback?state=${STATE}&token=${TOKEN}`],
    ["another scheme", `evil.app://auth/callback?state=${STATE}&token=${TOKEN}`],
    ["another host", `ai.quill.app://evil/callback?state=${STATE}&token=${TOKEN}`],
    ["another path", `ai.quill.app://auth/other?state=${STATE}&token=${TOKEN}`],
    ["user info", `ai.quill.app://x@auth/callback?state=${STATE}&token=${TOKEN}`],
    ["not a URL", "not a url"],
  ])("refuses a link from %s", (_label, url) => {
    expect(parseMobileAuthCallback(url, STATE)).toEqual({ ok: false, reason: "not-our-link" });
  });

  it("refuses our link when the app started no sign-in", () => {
    expect(parseMobileAuthCallback(good, null)).toEqual({ ok: false, reason: "no-pending-sign-in" });
  });

  it("refuses a different, missing or repeated state", () => {
    const other = "t".repeat(43);
    expect(parseMobileAuthCallback(good, other)).toEqual({ ok: false, reason: "state-mismatch" });
    expect(parseMobileAuthCallback(`ai.quill.app://auth/callback?token=${TOKEN}`, STATE)).toEqual({
      ok: false,
      reason: "state-mismatch",
    });
    expect(
      parseMobileAuthCallback(`ai.quill.app://auth/callback?state=${other}&state=${STATE}&token=${TOKEN}`, STATE),
    ).toEqual({ ok: false, reason: "state-mismatch" });
  });

  it("reports a failed Google sign-in and refuses a bad token", () => {
    expect(parseMobileAuthCallback(buildMobileAuthCallback({ state: STATE, error: "google" }), STATE)).toEqual({
      ok: false,
      reason: "sign-in-failed",
    });
    expect(parseMobileAuthCallback(`ai.quill.app://auth/callback?state=${STATE}&token=a<b`, STATE)).toEqual({
      ok: false,
      reason: "bad-token",
    });
    expect(parseMobileAuthCallback(`ai.quill.app://auth/callback?state=${STATE}`, STATE)).toEqual({
      ok: false,
      reason: "bad-token",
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
    const raw = (createdAt: number, returnPath = "/agent") => JSON.stringify({ state: STATE, returnPath, createdAt });
    expect(readPendingMobileSignIn(raw(now - 1000), now)).toEqual({
      state: STATE,
      returnPath: "/agent",
      createdAt: now - 1000,
    });
    expect(readPendingMobileSignIn(raw(now - MOBILE_AUTH_MAX_AGE_SECONDS * 1000 - 1), now)).toBeNull();
    expect(readPendingMobileSignIn(raw(now + 60_000), now)).toBeNull();
    expect(readPendingMobileSignIn("{", now)).toBeNull();
    expect(readPendingMobileSignIn(null, now)).toBeNull();
  });

  it("only returns to a same-origin path", () => {
    expect(sanitizeReturnPath("/agent?chat=1")).toBe("/agent?chat=1");
    for (const bad of ["//evil.example", "https://evil.example", "/\\evil.example", "/login", "agent", 42]) {
      expect(sanitizeReturnPath(bad)).toBe("/agent");
    }
  });
});

describe("GET /api/mobile/auth/start", () => {
  beforeEach(() => {
    signInSocial.mockReset();
  });

  it("refuses a missing or malformed state without starting Google sign-in", async () => {
    const { GET } = await import("@/app/api/mobile/auth/start/route");
    for (const q of ["", "?state=short", `?state=${STATE}%3Cscript`]) {
      const res = await GET(new NextRequest(`https://quill.test/api/mobile/auth/start${q}`));
      expect(res.status).toBe(400);
    }
    expect(signInSocial).not.toHaveBeenCalled();
  });

  it("starts Google sign-in in the browser and keeps the state in a short cookie", async () => {
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("set-cookie", "better-auth.state=abc; Path=/; HttpOnly");
    signInSocial.mockResolvedValue(
      new Response(JSON.stringify({ url: "https://accounts.google.com/o/oauth2/auth?x=1", redirect: false }), {
        status: 200,
        headers,
      }),
    );
    const { GET } = await import("@/app/api/mobile/auth/start/route");
    const res = await GET(new NextRequest(`https://quill.test/api/mobile/auth/start?state=${STATE}`));

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://accounts.google.com/o/oauth2/auth?x=1");
    const cookies = res.headers.getSetCookie().join("\n");
    expect(cookies).toContain("better-auth.state=abc");
    expect(cookies).toMatch(new RegExp(`${MOBILE_AUTH_STATE_COOKIE}=${STATE};.*Path=/api/mobile/auth`));
    expect(cookies).toMatch(/HttpOnly/i);
    expect(cookies).toMatch(/Max-Age=600/i);
    const body = signInSocial.mock.calls[0][0].body;
    expect(body).toMatchObject({ provider: "google", callbackURL: "/api/mobile/auth/finish", disableRedirect: true });
  });

  it("does not redirect anywhere but https", async () => {
    signInSocial.mockResolvedValue(new Response(JSON.stringify({ url: "javascript:alert(1)" }), { status: 200 }));
    const { GET } = await import("@/app/api/mobile/auth/start/route");
    const res = await GET(new NextRequest(`https://quill.test/api/mobile/auth/start?state=${STATE}`));
    expect(res.status).toBe(502);
  });
});

describe("GET /api/mobile/auth/finish", () => {
  beforeEach(() => {
    generateOneTimeToken.mockReset();
  });

  const request = (query = "", withState = true) =>
    new NextRequest(`https://quill.test/api/mobile/auth/finish${query}`, {
      headers: withState ? { cookie: `${MOBILE_AUTH_STATE_COOKIE}=${STATE}` } : {},
    });

  it("refuses without the state cookie and mints no token", async () => {
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    const res = await GET(request("", false));
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("ai.quill.app://");
    expect(generateOneTimeToken).not.toHaveBeenCalled();
  });

  it("sends the browser back to the app with a one-time token and the state", async () => {
    generateOneTimeToken.mockResolvedValue({ token: TOKEN });
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    const res = await GET(request());
    const html = await res.text();
    const link = buildMobileAuthCallback({ state: STATE, token: TOKEN }).replace(/&/g, "&#38;");
    expect(res.status).toBe(200);
    expect(html).toContain(`content="0;url=${link}"`);
    expect(html).toContain(`href="${link}"`);
    expect(html).not.toContain("<script");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.getSetCookie().join("\n")).toMatch(new RegExp(`${MOBILE_AUTH_STATE_COOKIE}=;.*Max-Age=0`));
  });

  it("returns an error to the app when Google failed or there is no session", async () => {
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    const failed = await (await GET(request("?error=access_denied"))).text();
    expect(failed).toContain("error=google");
    expect(failed).not.toContain("token=");
    expect(generateOneTimeToken).not.toHaveBeenCalled();

    generateOneTimeToken.mockResolvedValue({});
    const noSession = await (await GET(request())).text();
    expect(noSession).toContain("error=no_session");
    expect(noSession).not.toContain("token=");
  });

  it("returns an error to the app when issuing the token fails", async () => {
    generateOneTimeToken.mockRejectedValue(new Error("UNAUTHORIZED"));
    const { GET } = await import("@/app/api/mobile/auth/finish/route");
    const html = await (await GET(request())).text();
    expect(html).toContain("error=no_session");
    expect(html).not.toContain("token=");
  });
});
