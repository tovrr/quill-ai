import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const social = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ authClient: { signIn: { social } } }));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SocialSignInButton } from "@/components/auth/SocialSignInButton";
import { githubErrorPath, loginErrorText, onPageRestored, redirectToProvider, runSocialSignIn } from "@/lib/auth/social-sign-in";

describe("redirectToProvider", () => {
  beforeEach(() => vi.stubGlobal("window", { location: { origin: "https://nirlo.app" } }));
  afterEach(() => {
    vi.unstubAllGlobals();
    social.mockReset();
  });

  it("asks to come back to the page the user wanted", async () => {
    social.mockResolvedValue({ data: { url: "https://accounts.google.com/x", redirect: true }, error: null });
    await expect(redirectToProvider("google", "/agent")).resolves.toBeUndefined();
    expect(social).toHaveBeenCalledWith({ provider: "google", callbackURL: "https://nirlo.app/agent" });
  });

  it("comes back to the sign-in page, with the page wanted, when GitHub refuses", async () => {
    social.mockResolvedValue({ data: { url: "https://github.com/x", redirect: true }, error: null });
    await redirectToProvider("github", "/agent?chat=1");
    expect(social).toHaveBeenCalledWith({
      provider: "github",
      callbackURL: "https://nirlo.app/agent?chat=1",
      errorCallbackURL: "https://nirlo.app/login?provider=github&callbackUrl=%2Fagent%3Fchat%3D1",
    });
  });

  it("fails when the server refuses, which Better Auth returns without throwing", async () => {
    social.mockResolvedValue({ data: null, error: { status: 403, message: "Invalid origin" } });
    await expect(redirectToProvider("google", "/agent")).rejects.toThrow("Invalid origin");
    social.mockResolvedValue({ data: null, error: { status: 500 } });
    await expect(redirectToProvider("google", "/agent")).rejects.toThrow("500");
  });

  it("fails when no Google page comes back", async () => {
    social.mockResolvedValue({ data: null, error: null });
    await expect(redirectToProvider("google", "/agent")).rejects.toThrow();
  });
});

describe("runSocialSignIn", () => {
  const press = async (start: () => Promise<"leaving" | "elsewhere">) => {
    const setSpinning = vi.fn();
    const onFailedChange = vi.fn();
    await runSocialSignIn({ provider: "google", start, setSpinning, onFailedChange });
    return { spinning: setSpinning.mock.calls.flat(), failed: onFailedChange.mock.calls.flat() };
  };

  it("stops spinning and reports the failure when the sign-in is refused", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await press(() => Promise.reject(new Error("Invalid origin")))).toEqual({
      spinning: [true, false],
      failed: [false, true],
    });
    expect(log).toHaveBeenCalledWith("Google sign-in failed:", "Invalid origin");
    log.mockRestore();
  });

  it("clears the last failure and keeps spinning while the browser leaves for Google", async () => {
    expect(await press(async () => "leaving")).toEqual({ spinning: [true], failed: [false] });
  });

  it("stops spinning once the Android app has opened the system browser", async () => {
    expect(await press(async () => "elsewhere")).toEqual({ spinning: [true, false], failed: [false] });
  });
});

describe("onPageRestored", () => {
  it("resets only a page restored as it was left, until it stops listening", () => {
    const target = new EventTarget();
    const reset = vi.fn();
    const stop = onPageRestored(target as unknown as Window, reset);
    const show = (persisted: boolean) => target.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    show(false);
    expect(reset).not.toHaveBeenCalled();
    show(true);
    expect(reset).toHaveBeenCalledTimes(1);
    stop();
    show(true);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

describe("SocialSignInButton", () => {
  it("is not a submit button, so Enter in the login form signs in with the e-mail", () => {
    expect(renderToStaticMarkup(createElement(SocialSignInButton, { provider: "google" }))).toMatch(/<button[^>]*type="button"/);
  });

  it("has the same shape for both providers, whatever the length of the name", () => {
    const classes = (["google", "github"] as const).map((provider) => {
      const html = renderToStaticMarkup(createElement(SocialSignInButton, { provider }));
      return [html.match(/<button[^>]*class="([^"]*)"/)?.[1], html.match(/<svg[^>]*class="([^"]*)"/)?.[1]];
    });
    expect(classes[0]).toEqual(classes[1]);
    expect(classes[0][0]?.split(" ")).toContain("w-full");
  });
});

describe("loginErrorText", () => {
  const text = (query: string) => loginErrorText(new URLSearchParams(query));

  it("explains a refusal of GitHub with our own texts only", () => {
    expect(text(githubErrorPath("/agent", "account_not_linked").split("?")[1])).toMatch(/^An account already uses this email/);
    for (const code of ["email_not_verified", "email_not_found"]) {
      expect(text(`provider=github&error=${code}`)).toMatch(/^GitHub gave us no confirmed email/);
    }
    for (const code of ["access_denied", "constructor", "Call+this+number"]) {
      expect(text(`provider=github&error=${code}&error_description=x`)).toBe("GitHub sign-in did not finish. Please try again.");
    }
  });

  it("keeps the Google text of the Android app, and says nothing without an error", () => {
    expect(text("error=google_app")).toBe("Google sign-in did not finish. Please try again.");
    for (const query of ["", "provider=github", "error=other"]) expect(text(query)).toBe("");
  });
});
