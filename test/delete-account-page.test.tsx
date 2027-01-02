import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DeleteAccountPage from "@/app/delete-account/page";
import FrenchDeleteAccountPage from "@/app/fr/delete-account/page";
import PrivacyPage from "@/app/privacy/page";
import { DELETE_CONFIRMATION } from "@/lib/account/deletion-messages";
import { FR } from "@/lib/i18n/fr";

const text = (node: React.ReactNode) => renderToStaticMarkup(node).replaceAll("&#x27;", "'");

describe("/delete-account, the address given to Google Play", () => {
  it.each([
    ["English", <DeleteAccountPage key="en" />],
    ["French", <FrenchDeleteAccountPage key="fr" />],
  ])("names Nirlo and gives both ways, on the site and by email: %s", (_language, page) => {
    const html = text(page);
    expect(html).toMatch(/<h1[^>]*>[^<]*Nirlo/);
    expect(html).toContain('href="/settings#account"');
    expect(html).toContain("mailto:support@nirlo.app");
    expect(html).toContain(DELETE_CONFIRMATION);
  });

  it("uses the names of the French interface", () => {
    const html = text(<FrenchDeleteAccountPage />);
    for (const label of ["Settings", "Account", "Delete account", "Plan and usage"] as const) expect(html).toContain(FR[label]);
  });

  it("says the same as the privacy policy about what is deleted and kept", () => {
    const privacy = text(<PrivacyPage />);
    const page = text(<DeleteAccountPage />);
    for (const fact of [
      "chats, files, images, knowledge base, workflows, connections, agent keys and the activity of your agents are deleted from our database",
      "Usage statistics, such as the model, tokens and cost, are kept without a link to you.",
      "If the account had the free Pro trial, we keep a coded fingerprint of its email address for 12 months, only to give the trial once per address. The address cannot be read from it.",
      "Stripe keeps payment records as the law requires.",
    ]) {
      expect(privacy).toContain(fact);
      expect(page).toContain(fact);
    }
  });
});
