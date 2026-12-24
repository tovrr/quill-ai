import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const social = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ authClient: { signIn: { social } } }));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";
import { onPageRestored, redirectToGoogle, runGoogleSignIn } from "@/lib/auth/google-sign-in";

describe("redirectToGoogle", () => {
  beforeEach(() => vi.stubGlobal("window", { location: { origin: "https://nirlo.app" } }));
  afterEach(() => {
    vi.unstubAllGlobals();
    social.mockReset();
  });

  it("asks to come back to the page the user wanted", async () => {
    social.mockResolvedValue({ data: { url: "https://accounts.google.com/x", redirect: true }, error: null });
    await expect(redirectToGoogle("/agent")).resolves.toBeUndefined();
    expect(social).toHaveBeenCalledWith({ provider: "google", callbackURL: "https://nirlo.app/agent" });
  });

  it("fails when the server refuses, which Better Auth returns without throwing", async () => {
    social.mockResolvedValue({ data: null, error: { status: 403, message: "Invalid origin" } });
    await expect(redirectToGoogle("/agent")).rejects.toThrow("Invalid origin");
    social.mockResolvedValue({ data: null, error: { status: 500 } });
    await expect(redirectToGoogle("/agent")).rejects.toThrow("500");
  });

  it("fails when no Google page comes back", async () => {
    social.mockResolvedValue({ data: null, error: null });
    await expect(redirectToGoogle("/agent")).rejects.toThrow();
  });
});

describe("runGoogleSignIn", () => {
  const press = async (start: () => Promise<"leaving" | "elsewhere">) => {
    const setSpinning = vi.fn();
    const onFailedChange = vi.fn();
    await runGoogleSignIn({ start, setSpinning, onFailedChange });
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

describe("GoogleSignInButton", () => {
  it("is not a submit button, so Enter in the login form signs in with the e-mail", () => {
    expect(renderToStaticMarkup(createElement(GoogleSignInButton))).toMatch(/<button[^>]*type="button"/);
  });
});
