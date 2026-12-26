import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLANS } from "@/lib/stripe/types";

const { cookie, retrieve } = vi.hoisted(() => ({ cookie: { value: "en" }, retrieve: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => cookie }) }));
vi.mock("@/lib/stripe/client", () => ({ stripeClient: { stripe: { checkout: { sessions: { retrieve } } } } }));

import SuccessPage, { generateMetadata } from "@/app/success/page";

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
  cookie.value = "en";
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

  it("is in French for who chose French, the features included", async () => {
    vi.stubEnv("STRIPE_PRICE_ID_PRO", "price_pro");
    retrieve.mockResolvedValue(checkout("price_pro"));
    cookie.value = "fr";
    const html = await render("cs_test");
    for (const text of ["Bienvenue dans l’offre Pro\u00a0!", "Votre abonnement Pro est actif.", "Vos nouvelles fonctions"]) expect(html).toContain(text);
    for (const feature of PLANS.PRO.features) expect(html).not.toContain(feature);
    expect((await generateMetadata()).title).toBe("Paiement — Nirlo");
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

  it("has a tab title and a description that announce nothing", async () => {
    expect(await generateMetadata()).toEqual({ title: "Payment — Nirlo", description: "The status of your Nirlo payment." });
    cookie.value = "fr";
    expect(await generateMetadata()).toEqual({ title: "Paiement — Nirlo", description: "L’état de votre paiement Nirlo." });
  });

  it("announces a payment and its e-mail only once the payment is confirmed", async () => {
    vi.stubEnv("STRIPE_PRICE_ID_PRO", "price_pro");
    const email = { en: "Your billing confirmation has been sent", fr: "La confirmation a été envoyée" };
    const title = { en: "Checking your payment", fr: "Vérification du paiement" };
    for (const locale of ["en", "fr"] as const) {
      cookie.value = locale;
      retrieve.mockResolvedValue(checkout("price_pro"));
      const paid = await render("cs_test");
      expect(paid).toContain(email[locale]);
      expect(paid).not.toContain(title[locale]);

      retrieve.mockResolvedValue({ ...checkout("price_pro"), payment_status: "unpaid" });
      const pending = await render("cs_test");
      retrieve.mockResolvedValue(checkout("price_other"));
      const unknownPrice = await render("cs_test");
      retrieve.mockRejectedValue(new Error("unavailable"));
      for (const html of [pending, unknownPrice, await render("cs_test"), await render()]) {
        expect(html).toContain(title[locale]);
        expect(html).not.toContain(email[locale]);
      }
    }
  });
});
