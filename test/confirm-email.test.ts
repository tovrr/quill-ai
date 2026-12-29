import { expect, it, vi } from "vitest";

const verifyEmail = vi.hoisted(() => vi.fn(async () => Response.json({ status: true })));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { verifyEmail } } }));
vi.mock("@/lib/observability/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/observability/rate-limit")>()),
  checkRateLimit: async ({ max }: { max: number }) => ({ allowed: false, limit: max, remaining: 0, retryAfterSeconds: 900, unavailable: true }),
}));

import { POST } from "@/app/api/confirm-email/route";

it("still confirms, up to its limit, while the shared counter cannot answer", async () => {
  const confirm = () => POST(new Request("http://localhost/api/confirm-email", { method: "POST", body: JSON.stringify({ token: "t" }) }));
  for (let i = 0; i < 60; i += 1) expect((await confirm()).status).toBe(200);
  expect((await confirm()).status).toBe(429);
  expect(verifyEmail).toHaveBeenCalledTimes(60);
});
