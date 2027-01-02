import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FrenchPricingPage from "@/app/fr/pricing/page";
import PricingPage from "@/app/pricing/page";
import { PRO_SALES_OPEN } from "@/lib/stripe/types";
import PrivacyPage from "@/app/privacy/page";
import SecurityPage from "@/app/security/page";
import TermsPage from "@/app/terms/page";

const text = (html: string) => html.replace(/&#x27;/g, "'").replace(/<[^>]+>/g, " ");

describe("/privacy", () => {
  const html = text(renderToStaticMarkup(<PrivacyPage />));

  it("says what account deletion removes and what stays", () => {
    expect(html).toContain("agent keys and the activity of your agents are deleted from our database.");
    expect(html).toContain("Usage statistics, such as the model, tokens and cost, are kept without a link to you.");
    expect(html).toContain("you need to cancel it before you can delete your account.");
  });

  it("does not promise that everything is erased, and names publishing to GitHub", () => {
    expect(html).not.toMatch(/all associated data|your account and all data/);
    expect(html).toContain("Nirlo creates a branch and a pull request in your repository.");
  });

  it("names every AI provider that can receive messages", () => {
    expect(html).toContain("Your messages are sent to the AI providers listed on this page, and their own terms apply.");
    for (const provider of ["Google (Gemini API)", "OpenRouter", "Vercel AI Gateway", "OpenAI:"]) {
      expect(html).toContain(provider);
    }
  });

  it("says what the search provider may do with the queries", () => {
    expect(html).toContain("Tavily may use search queries to improve its service");
  });

  it("names the service that sends the emails", () => {
    expect(html).toContain("Resend: sends the emails about your account");
  });

  it("points to the real download", () => {
    expect(html).toContain("(Settings → Privacy → Download your data)");
  });

  it("no longer states what the code does not do", () => {
    expect(html).not.toMatch(/JWT|session length|within 30 days|Settings → Export|transactional emails/);
  });
});

describe("/security", () => {
  it("names the service that sends the emails, as /privacy does", () => {
    const html = text(renderToStaticMarkup(<SecurityPage />));
    expect(html).toMatch(/Resend\s+Sends account emails, such as a password reset\s+When Nirlo sends you an email, or you write to us from the app/);
  });
});

describe("/terms", () => {
  const html = text(renderToStaticMarkup(<TermsPage />));

  it("describes failed payments, limits and deletion as they work", () => {
    expect(html).toContain("If a payment fails, paid features stop until the payment succeeds.");
    expect(html).toContain("The monthly limit resets on the 1st of each month (UTC).");
    expect(html).toContain("once any subscription that renews has been cancelled.");
    expect(html).not.toContain("grace period");
  });
});

describe("/pricing", () => {
  it("names the settings section where a plan is cancelled", () => {
    expect(text(renderToStaticMarkup(<PricingPage />))).toContain("Cancel from Settings → Plan and usage at any time.");
  });

  it("offers the trial instead of a purchase while Pro is not on sale", () => {
    expect(PRO_SALES_OPEN).toBe(false);
    for (const [page, trial, notice, button] of [
      [<PricingPage key="en" />, "Try Pro free for 7 days", "Pro is not on sale yet. Each email address gets 7 days of Pro, once, after it is confirmed, no card required.", "Start Pro"],
      [<FrenchPricingPage key="fr" />, "Essayer Pro 7 jours gratuitement", "Pro n’est pas encore en vente. Chaque adresse e-mail donne droit à 7 jours de Pro, une seule fois, après sa confirmation, sans carte bancaire.", "Choisir Pro"],
    ] as const) {
      const html = renderToStaticMarkup(page);
      expect(html).toMatch(new RegExp(`href="/login\\?tab=signup"[^>]*>${trial}</a>`));
      expect(text(html)).toContain(notice);
      expect(text(html)).not.toMatch(new RegExp(`${button}|right away|tout de suite`));
    }
  });
});
