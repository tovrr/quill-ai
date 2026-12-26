import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { linkSocial, button } = vi.hoisted(() => ({
  linkSocial: vi.fn(),
  button: { press: undefined as undefined | (() => Promise<void>) },
}));
vi.mock("@/lib/auth/client", () => ({ authClient: { linkSocial } }));
// Keeps what the button does when pressed: these tests have no DOM to click in.
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, onClick, disabled }: ComponentProps<"button">) => {
    button.press = onClick as unknown as typeof button.press;
    return <button disabled={disabled}>{children}</button>;
  },
}));

import { LinkGithub } from "@/components/settings/LinkGithub";
import { LINK_FAILED, linkErrorText, redirectToLinkGithub, runLinkGithub } from "@/lib/auth/link-github";

const show = (props: Partial<Parameters<typeof LinkGithub>[0]>) =>
  renderToStaticMarkup(<LinkGithub linked={false} inAndroidApp={false} refusal={null} {...props} />);

describe("LinkGithub", () => {
  it("offers the button only where GitHub can come back to the session", () => {
    expect(show({})).toContain("Link GitHub</button>");
    expect(show({ inAndroidApp: true })).not.toContain("<button");
    expect(show({ inAndroidApp: true })).toContain("open nirlo.app in your browser");
    expect(show({ linked: true })).not.toContain("<button");
  });

  it("shows why the last try was refused, unless GitHub is linked since", () => {
    expect(show({ refusal: LINK_FAILED })).toContain(LINK_FAILED);
    expect(show({ refusal: LINK_FAILED, linked: true })).not.toContain(LINK_FAILED);
  });
});

describe("linkErrorText", () => {
  it("never shows a text from the address", () => {
    expect(linkErrorText({})).toBeNull();
    expect(linkErrorText({ error: "email_does_not_match" })).toBeNull();
    expect(linkErrorText({ link: "github", error: "<b>call us</b>" })).toBe(LINK_FAILED);
    expect(linkErrorText({ link: "github", error: "constructor" })).toBe(LINK_FAILED);
  });
});

describe("the press of the button", () => {
  const leaving = { data: { url: "https://github.com/x", redirect: true }, error: null };
  const REQUEST = {
    provider: "github",
    callbackURL: "https://nirlo.app/settings#account",
    errorCallbackURL: "https://nirlo.app/settings?link=github#account",
  };

  beforeEach(() => vi.stubGlobal("window", { location: { origin: "https://nirlo.app" } }));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    linkSocial.mockReset();
  });

  it("asks Better Auth to link GitHub, and to come back to the account settings", async () => {
    linkSocial.mockResolvedValue(leaving);
    show({});
    await button.press!();
    expect(linkSocial.mock.calls).toEqual([[REQUEST]]);
  });

  it("fails when the server refuses, or gives no page to open", async () => {
    linkSocial.mockResolvedValue({ data: null, error: { status: 403, message: "Invalid origin" } });
    await expect(redirectToLinkGithub()).rejects.toThrow("Invalid origin");
    linkSocial.mockResolvedValue({ data: null, error: { status: 500 } });
    await expect(redirectToLinkGithub()).rejects.toThrow("500");
    linkSocial.mockResolvedValue({ data: { redirect: false }, error: null });
    await expect(redirectToLinkGithub()).rejects.toThrow("No GitHub page");
  });

  /** What the button is told, in order. */
  async function press() {
    const told: unknown[] = [];
    await runLinkGithub({ setBusy: (busy) => told.push({ busy }), setProblem: (problem) => told.push({ problem }) });
    return told;
  }

  it("stays busy while the browser leaves for GitHub", async () => {
    linkSocial.mockResolvedValue(leaving);
    expect(await press()).toEqual([{ busy: true }, { problem: null }]);
  });

  it.each([
    ["a refusal", () => linkSocial.mockResolvedValue({ data: null, error: { status: 403 } })],
    ["no page", () => linkSocial.mockResolvedValue({ data: null, error: null })],
    ["no network", () => linkSocial.mockRejectedValue(new TypeError("Failed to fetch"))],
  ])("stops being busy and says so after %s", async (_case, arrange) => {
    arrange();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await press()).toEqual([{ busy: true }, { problem: null }, { busy: false }, { problem: LINK_FAILED }]);
    expect(log).toHaveBeenCalledWith("Linking GitHub failed:", expect.any(String));
  });
});
