import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const social = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ authClient: { signIn: { social } } }));

import { redirectToGoogle } from "@/lib/auth/google-sign-in";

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
