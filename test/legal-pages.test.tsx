import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";

const text = (html: string) => html.replace(/&#x27;/g, "'").replace(/<[^>]+>/g, " ");

describe("/privacy", () => {
  const html = text(renderToStaticMarkup(<PrivacyPage />));

  it("says what account deletion removes and what stays", () => {
    expect(html).toContain("are deleted from our database right away.");
    expect(html).toContain("Usage statistics (model, tokens, cost) are kept without a link to you.");
    expect(html).toContain("you need to cancel it before you can delete your account.");
  });

  it("does not promise that everything is erased, and names publishing to GitHub", () => {
    expect(html).not.toMatch(/all associated data|your account and all data/);
    expect(html).toContain("Nirlo creates a branch and a pull request in your repository.");
  });

  it("says what the AI and search providers may do with the data", () => {
    expect(html).toContain("On OpenRouter, we turned off routing to providers that may train on your prompts.");
    expect(html).toContain("Tavily may use search queries to improve its service");
  });

  it("points to the real download", () => {
    expect(html).toContain("(Settings → Privacy → Download your data)");
  });

  it("no longer states what the code does not do", () => {
    expect(html).not.toMatch(/JWT|session length|within 30 days|Settings → Export|transactional emails/);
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
