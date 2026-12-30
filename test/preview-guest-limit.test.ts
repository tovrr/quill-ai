import { beforeEach, expect, it, vi } from "vitest";

const { checkRateLimit, getSession } = vi.hoisted(() => ({ checkRateLimit: vi.fn(), getSession: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession } } }));
vi.mock("@/lib/observability/rate-limit", async (original) => ({ ...(await original<object>()), checkRateLimit }));

import { POST } from "@/app/api/preview/route";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";

const preview = () =>
  POST(
    new Request("http://localhost/api/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files: { "src/App.js": "export default () => <p>Hi</p>;" } }),
    }) as Parameters<typeof POST>[0],
  );

beforeEach(() => {
  vi.stubEnv("API_PREVIEW_GUEST_FREE_ATTEMPTS", undefined);
  checkRateLimit.mockReset().mockResolvedValue({ allowed: true });
  getSession.mockReset().mockResolvedValue(null);
});

it("gives a visitor without an account 20 React previews a day", async () => {
  expect((await preview()).status).toBe(200);
  expect(checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ max: 20, windowMs: 86_400_000 }));
  checkRateLimit.mockResolvedValue({ allowed: false });
  expect((await preview()).status).toBe(401);
});

it("does not count those of an account by day", async () => {
  getSession.mockResolvedValue({ user: { id: "u1" } });
  expect((await preview()).status).toBe(200);
  expect(checkRateLimit).toHaveBeenCalledTimes(1);
  expect(checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ windowMs: 60_000 }));
});

it.each([
  ["a guest", null],
  ["an account", { user: { id: "u1" } }],
])("does not say that a limit is reached when the count could not be read, for %s", async (_who, session) => {
  getSession.mockResolvedValue(session);
  checkRateLimit.mockResolvedValue({ allowed: false, unavailable: true, retryAfterSeconds: 30 });
  const response = await preview();
  expect(response.status).toBe(503);
  expect(response.headers.get("retry-after")).toBe("30");
  expect((await response.json()).error).toBe(LIMIT_UNAVAILABLE_MESSAGE);
});
