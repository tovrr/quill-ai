import { isValidElement, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { effects, setSignedIn, state, getSession } = vi.hoisted(() => ({
  effects: [] as (() => void)[],
  setSignedIn: vi.fn(),
  state: { signedIn: false },
  getSession: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => void) => void effects.push(effect),
  useState: () => [state.signedIn, setSignedIn],
}));
vi.mock("@/lib/auth/client", () => ({ authClient: { getSession } }));

import { TrialLink } from "@/components/pricing/TrialLink";

const shown = () => TrialLink({ children: "Try" }) as ReactElement<{ href: string }> | null;
const runEffect = async () => {
  shown();
  effects.at(-1)?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("the trial link of /pricing", () => {
  afterEach(() => {
    effects.length = 0;
    state.signedIn = false;
    vi.clearAllMocks();
  });

  it("leads a visitor to sign up", async () => {
    getSession.mockResolvedValue({ data: null });
    await runEffect();
    expect(setSignedIn).not.toHaveBeenCalled();
    const link = shown();
    expect(isValidElement(link)).toBe(true);
    expect(link?.props.href).toBe("/login?tab=signup");
  });

  it("is not shown to someone signed in, who cannot start a trial", async () => {
    getSession.mockResolvedValue({ data: { user: { id: "u1" } } });
    await runEffect();
    expect(setSignedIn).toHaveBeenCalledWith(true);
    state.signedIn = true;
    expect(shown()).toBeNull();
  });

  it("stays when the session cannot be read", async () => {
    getSession.mockRejectedValue(new Error("offline"));
    await runEffect();
    expect(setSignedIn).not.toHaveBeenCalled();
  });
});
