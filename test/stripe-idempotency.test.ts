import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(async (_params: unknown, _options: { idempotencyKey: string }) => ({ url: "https://checkout.test" })),
  createCustomer: vi.fn(async (_params: unknown, _options: { idempotencyKey: string }) => ({ id: "cus_1" })),
}));
vi.mock("server-only", () => ({}));
vi.mock("stripe", () => ({
  default: class {
    customers = { create: mocks.createCustomer };
    checkout = { sessions: { create: mocks.createSession } };
  },
}));

import { stripeClient } from "@/lib/stripe/client";

const page = (previousSessionId: string | null, userId = "user_1") =>
  stripeClient.createCheckoutSession({
    userId,
    customerId: "cus_1",
    priceId: "price_pro",
    successUrl: "https://app.test/success",
    cancelUrl: "https://app.test/pricing",
    previousSessionId,
  });
const keys = (mock: { mock: { calls: Array<[unknown, { idempotencyKey: string }]> } }) =>
  mock.mock.calls.map(([, options]) => options.idempotencyKey);

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  vi.useFakeTimers({ now: new Date("2026-12-23T10:01:00Z") });
  mocks.createSession.mockClear();
  mocks.createCustomer.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Stripe idempotency keys", () => {
  it("gives a double click the same payment page", async () => {
    await Promise.all([page(null), page(null)]);
    const [first, second] = keys(mocks.createSession);
    expect(first).toBe(second);
    expect(first.length).toBeLessThanOrEqual(255);
  });

  it("gives a new page once the previous one was closed, to another account, or later", async () => {
    await page(null);
    await page("cs_1");
    await page(null, "user_2");
    vi.advanceTimersByTime(10 * 60 * 1000);
    await page(null);
    expect(new Set(keys(mocks.createSession)).size).toBe(4);
  });

  it("creates one customer for a double click, without the e-mail in the key", async () => {
    const user = { id: "user_1", email: "buyer@example.test" };
    await Promise.all([stripeClient.createCustomer(user), stripeClient.createCustomer(user)]);
    const [first, second] = keys(mocks.createCustomer);
    expect(first).toBe(second);
    expect(first).not.toContain("buyer");
  });
});
