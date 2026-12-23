import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLANS } from "@/lib/stripe/types";

const retrieve = vi.hoisted(() => vi.fn());
vi.mock("@/lib/stripe/client", () => ({ stripeClient: { stripe: { checkout: { sessions: { retrieve } } } } }));

import SuccessPage from "@/app/success/page";

const render = async (sessionId?: string) =>
  renderToStaticMarkup(await SuccessPage({ searchParams: Promise.resolve({ session_id: sessionId }) }));

const checkout = (priceId: string) => ({
  payment_status: "paid",
  status: "complete",
  line_items: { data: [{ price: { id: priceId } }] },
});

afterEach(() => {
  vi.unstubAllEnvs();
  retrieve.mockReset();
});

describe("page shown after a payment", () => {
  it("lists what /pricing sells with Pro, and nothing unlimited", async () => {
    vi.stubEnv("STRIPE_PRICE_ID_PRO", "price_pro");
    retrieve.mockResolvedValue(checkout("price_pro"));
    const html = await render("cs_test");
    expect(html).toContain("Welcome to Pro!");
    for (const feature of PLANS.PRO.features) expect(html).toContain(feature);
    expect(html).not.toMatch(/unlimited/i);
  });

  it("lists the Team features to a Team buyer", async () => {
    vi.stubEnv("STRIPE_PRICE_ID_TEAM", "price_team");
    retrieve.mockResolvedValue(checkout("price_team"));
    const html = await render("cs_test");
    for (const feature of PLANS.TEAM.features) expect(html).toContain(feature);
  });

  it("promises no feature when the payment cannot be read", async () => {
    retrieve.mockRejectedValue(new Error("unavailable"));
    for (const html of [await render("cs_test"), await render()]) expect(html).not.toContain("Your new features");
  });

  it("announces no plan for a price it does not know", async () => {
    vi.stubEnv("STRIPE_PRICE_ID_PRO", "price_pro");
    retrieve.mockResolvedValue(checkout("price_other"));
    const html = await render("cs_test");
    expect(html).not.toContain("is now active");
    expect(html).not.toContain("Your new features");
  });

  it("does not call a plan active while its payment is pending", async () => {
    vi.stubEnv("STRIPE_PRICE_ID_PRO", "price_pro");
    retrieve.mockResolvedValue({ ...checkout("price_pro"), payment_status: "unpaid" });
    const html = await render("cs_test");
    expect(html).not.toContain("is now active");
    expect(html).toContain("Your payment is processing.");
    expect(html).not.toContain("Your new features");
  });
});
