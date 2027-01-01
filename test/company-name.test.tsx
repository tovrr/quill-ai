import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CompanyNameCard } from "@/components/agent/CompanyNameCard";
import { LocaleProvider } from "@/components/LocaleProvider";
import { COMPANY_NAME_MAX_LENGTH, joinHeldRequest, losesCompanyName, shouldAskCompanyName, withCompanyName } from "@/lib/chat/company-name";
import { detectBuildIntent } from "@/lib/chat/build-intent";
import { FR } from "@/lib/i18n/fr";
import { LOCALES, translate, type Locale, type Messages } from "@/lib/i18n/translate";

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
    "Crée un site pour mon restaurant chez léa",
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

describe("a long text", () => {
  it.each([
    ["sentences", "Un texte. ".repeat(4_000)],
    ["capitals in a list", "- A\n".repeat(10_000)],
    ["dashes", "a-".repeat(20_000)],
  ])("is read at once: %s", (_case, long) => {
    const text = "Crée un site pour mon restaurant. ";
    const start = performance.now();
    expect(shouldAskCompanyName({ text: text + long })).toBe(true);
    expect(shouldAskCompanyName({ text, aboutUser: long })).toBe(true);
    // Was over a second; takes a few milliseconds.
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("still gives its name at the end", () => {
    const text = `Crée un site pour mon restaurant. ${"Un texte. ".repeat(4_000)}`;
    expect(shouldAskCompanyName({ text: `${text}Voici    Belmobile` })).toBe(false);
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

  it("is completed by a short text typed in the composer", () => {
    expect(joinHeldRequest(held, "Chez Paul")).toEqual({ text: `${held}\n\nChez Paul`, draft: null });
  });

  it("never takes a word of the composer as the given name", () => {
    const page = (html: string) => ({ payload: { html } });
    const { text } = joinHeldRequest(held, "oui fais-le");
    expect(text).toBe(`${held}\n\noui fais-le`);
    expect(losesCompanyName(page("oui fais-le"), page("[Nom de l’entreprise]"), text)).toBe(false);
  });

  it("goes back to the composer when something else is sent, and is replaced by a new request", () => {
    for (const typed of ["Combien ça coûte ?", "Peux-tu créer un site en anglais ?", "a ".repeat(60)]) {
      expect(joinHeldRequest(held, typed), typed).toEqual({ text: typed, draft: held });
    }
    expect(joinHeldRequest(held, "Crée une appli de dépenses")).toEqual({ text: "Crée une appli de dépenses", draft: null });
  });
});

describe("losesCompanyName", () => {
  const page = (html: string) => ({ type: "page", payload: { html } });

  it("sees a name of the user that a pass replaced", () => {
    for (const locale of [FR, null]) {
      const request = withCompanyName("Crée un site", 'Paul & "Fils"', (text, values) => translate(locale, text, values));
      const draft = page('<h1>Paul &amp; "Fils"</h1>');
      expect(losesCompanyName(draft, page("<h1>PAUL & &quot;FILS&quot;</h1>"), request)).toBe(false);
      expect(losesCompanyName(draft, page("<h1>Chez Marcel</h1>"), request)).toBe(true);
      // The draft never had it: the rewrite is not worse.
      expect(losesCompanyName(page("<h1>Hi</h1>"), page("<h1>Ho</h1>"), request)).toBe(false);
    }
    expect(losesCompanyName(page("a"), page("b"), "Crée un site")).toBe(false);
  });

  it.each([
    ["L'Atelier", ["L&#39;Atelier", "L&rsquo;Atelier", "L’Atelier", "L&#x2019;ATELIER", "const name = 'L\\'Atelier';", "L\\u2019Atelier"]],
    ['Chez "Léa"', ["Chez &quot;Léa&quot;", "Chez « Léa »", "Chez “L&eacute;a”", 'name: "Chez \\"Léa\\""', "Chez <em>Léa</em>", "Chez\n  Léa"]],
  ])("keeps %s however it is written", (name, spellings) => {
    for (const locale of [FR, null]) {
      const request = withCompanyName("Crée un site", name, (text, values) => translate(locale, text, values));
      for (const one of spellings) {
        for (const other of [name, ...spellings]) expect(losesCompanyName(page(one), page(other), request), `${one} > ${other}`).toBe(false);
        expect(losesCompanyName(page(one), page("L'Auberge, chez Léon"), request), one).toBe(true);
      }
    }
  });

  it("knows the line of the card in every language of the app", () => {
    const messages: Record<Locale, Messages | null> = { en: null, fr: FR };
    for (const locale of LOCALES) {
      const request = withCompanyName("Hi", "Paul", (text, values) => translate(messages[locale], text, values));
      expect(losesCompanyName(page("Paul"), page("Marcel"), request), locale).toBe(true);
    }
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
