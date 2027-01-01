import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CompanyNameCard } from "@/components/agent/CompanyNameCard";
import { LocaleProvider } from "@/components/LocaleProvider";
import { COMPANY_NAME_MAX_LENGTH, joinHeldRequest, keepsCompanyName, shouldAskCompanyName, withCompanyName } from "@/lib/chat/company-name";
import { detectBuildIntent } from "@/lib/chat/build-intent";
import { FR } from "@/lib/i18n/fr";
import { translate } from "@/lib/i18n/translate";

const t = (text: Parameters<typeof translate>[1], values?: Parameters<typeof translate>[2]) => translate(FR, text, values);

describe("shouldAskCompanyName", () => {
  it.each([
    "Build a landing page for a bike repair shop",
    "Build a website for my business",
    "Create a restaurant website",
    "I want a website for my bakery in Brussels",
    "Build me a Site for my Restaurant",
    "Create a landing page for a dentist. Use React and Tailwind.",
    "Crée un site pour mon entreprise",
    "Je veux un site pour mon restaurant à Bruxelles",
    "Crée-moi un site vitrine pour ma boulangerie",
    "Bonjour, je voudrais un site internet pour mon salon de coiffure",
    "Fais une page d'accueil pour un plombier",
  ])("asks: %s", (text) => {
    expect(shouldAskCompanyName({ text })).toBe(true);
  });

  it.each([
    // The name is there.
    "Build a website for my bakery Chez Paul",
    "Crée un site pour Belmobile, mon magasin de réparation",
    "Crée un site pour mon restaurant « la table ronde »",
    'Build a landing page for a shop called "bikers"',
    "Build a website for my shop, belmobile.be",
    "Crée un site pour ma boulangerie qui s'appelle paul",
    // Not the user's business, or the user wants a made-up one.
    "Build a landing page for a fictional bakery",
    "Crée un site de démo pour un restaurant",
    "Build a website for my bakery and invent a name",
    "Build a landing page for a SaaS that helps a restaurant",
    "Build a landing page for a tool for restaurants",
    // Not a site.
    "Build an expense tracker app",
    "Build a stock app for my shop",
    "Write a report on my company in the canvas",
    "How do I build a website for my business?",
    "Build a website for my club",
    "Hello",
  ])("sends at once: %s", (text) => {
    expect(shouldAskCompanyName({ text })).toBe(false);
  });

  it("does not ask when the settings give the name", () => {
    const text = "Build a website for my business";
    expect(shouldAskCompanyName({ text, aboutUser: "I own Chez Paul, a bakery." })).toBe(false);
    expect(shouldAskCompanyName({ text, aboutUser: "Keep answers short." })).toBe(true);
  });
});

describe("the request that waits", () => {
  const held = "Crée un site pour mon restaurant";

  it("gets the name on a line of its own, and stays a request for a site", () => {
    const text = withCompanyName(held, "  Chez\n Paul ", t);
    expect(text).toBe(`${held}\n\nNom de l’entreprise\u00a0: Chez Paul`);
    expect(detectBuildIntent(text)).toBe(true);
    expect(shouldAskCompanyName({ text })).toBe(false);
    expect(withCompanyName(held, " ", t)).toBe(held);
    expect(withCompanyName("", "x".repeat(200), t).endsWith(`\u00a0: ${"x".repeat(COMPANY_NAME_MAX_LENGTH)}`)).toBe(true);
  });

  it("is completed by a short text typed in the composer, and replaced by anything else", () => {
    expect(joinHeldRequest(held, "Chez Paul")).toBe(`${held}\n\nChez Paul`);
    for (const typed of ["Combien ça coûte ?", "Crée une appli de dépenses", "a ".repeat(60)]) {
      expect(joinHeldRequest(held, typed), typed).toBe(typed);
    }
  });
});

describe("keepsCompanyName", () => {
  const page = (html: string) => ({ type: "page", payload: { html } });

  it("sees a label that a pass replaced with a made-up name", () => {
    const draft = page("<h1>[Nom de l'entreprise]</h1>");
    expect(keepsCompanyName(draft, page("<h1>Le Petit Four</h1>"), "")).toBe(false);
    for (const same of ["[Nom de l’entreprise]", "[Nom de l&#39;entreprise]", "[NOM DE L'ENTREPRISE]", "[Company name]"]) {
      expect(keepsCompanyName(draft, page(`<h2>${same}</h2>`), ""), same).toBe(true);
    }
  });

  it("sees a name of the user that a pass replaced", () => {
    for (const locale of [FR, null]) {
      const request = withCompanyName("Crée un site", 'Paul & "Fils"', (text, values) => translate(locale, text, values));
      const draft = page('<h1>Paul &amp; "Fils"</h1>');
      expect(keepsCompanyName(draft, page("<h1>PAUL & &quot;FILS&quot;</h1>"), request)).toBe(true);
      expect(keepsCompanyName(draft, page("<h1>Chez Marcel</h1>"), request)).toBe(false);
      // The draft never had it: the rewrite is not worse.
      expect(keepsCompanyName(page("<h1>Hi</h1>"), page("<h1>Ho</h1>"), request)).toBe(true);
    }
    expect(keepsCompanyName(page("a"), page("b"), "Crée un site")).toBe(true);
  });
});

describe("CompanyNameCard", () => {
  it("asks one question that can be skipped, in French too", () => {
    const card = createElement(CompanyNameCard, { request: "Crée un site", onName: () => {}, onSkip: () => {} });
    const html = renderToStaticMarkup(card);
    for (const text of ["What is your company’s name?", "[Company name]", "Create the site", "Skip"]) expect(html).toContain(text);
    const french = renderToStaticMarkup(createElement(LocaleProvider, { messages: FR, children: card } as never));
    for (const text of ["Quel est le nom de votre entreprise", "[Nom de l’entreprise]", "Créer le site", "Passer"]) expect(french).toContain(text);
  });
});
