import { afterEach, describe, expect, it, vi } from "vitest";
import { activeWorkflowLimitText } from "@/lib/autopilot/active-limit";
import { NETWORK_ERROR_MESSAGE, sendWorkflowStatus } from "@/lib/autopilot/status-change";
import { inEnglish } from "@/lib/i18n/translate";

vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: vi.fn() }));

const send = () => sendWorkflowStatus({ id: "wf-1", name: "Digest" }, "active", inEnglish);
const answer = (res: () => Promise<Response>) => {
  const fetch = vi.fn(res);
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

afterEach(() => vi.unstubAllGlobals());

describe("pausing or resuming a workflow from the page", () => {
  it("sends the new status, and has nothing to show when it worked", async () => {
    const fetch = answer(async () => Response.json({ workflow: {} }));
    expect(await send()).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      "/api/autopilot/workflows/wf-1",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ status: "active" }) }),
    );
  });

  it("shows the reason of the server when it refuses", async () => {
    const error = activeWorkflowLimitText(3);
    answer(async () => Response.json({ error }, { status: 409 }));
    expect(await send()).toBe(error);
  });

  it("shows a general message when the refusal has no reason, or when the network fails", async () => {
    answer(async () => new Response("oops", { status: 500 }));
    expect(await send()).toBe('Could not update "Digest". Please try again.');
    answer(async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await send()).toBe(NETWORK_ERROR_MESSAGE);
  });
});
