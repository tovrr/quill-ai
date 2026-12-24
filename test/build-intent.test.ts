import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asksForCanvas, detectBuildIntent } from "@/lib/chat/build-intent";
import { STARTER_PROMPTS } from "@/components/HeroInput";
import { HOME_SUGGESTIONS } from "@/components/agent/ChatHome";
import { FR } from "@/lib/i18n/fr";

const TEXTS = [
  "Write a 1000-word guide on how to make bread",
  "Write a report on what makes a good manager",
  "Create a report on remote work",
  "Make a 7-day meal plan",
  "Generate a table comparing Python and Go",
  "Create a study plan for my exam",
  "Write a short brief: how do I create a habit?",
  "How do I make my plants grow quickly?",
  "Can you make this shorter? It is for my doctor.",
  "What makes a guitar sound good?",
  "Make a list of 10 fruit recipes",
  "Explain how designers build a suitable outfit",
  "How does React make updates fast?",
  "Create a business proposal for a bakery",
  "Make a plan of a 3-page essay",
  "Write a guide on how to build a website",
  "How do I build a website with React?",
  "What does it cost to build an app?",
  "Create website copy for my bakery",
  "Make a list of websites for learning Dutch",
  "Make the table wider",
  "Écris un rapport sur le télétravail",
  "Écris un guide de 1000 mots sur le pain",
  "Crée un plan de repas pour 7 jours",
  "Explique le design du bâtiment qui est à Bruxelles",
  "Fais un tableau comparatif Python et Go",
  "Je suis designer, écris-moi une lettre de motivation",
  "Résume cette page",
  "Comment créer un site web ?",
  "Combien coûte de faire un site ?",
  "Donne-moi une recette rapide",
  "Quelle est la capitale du Japon ?",
];

const PAGES = [
  "Build a landing page for a coffee subscription startup with Tailwind.",
  "Create a website for my bakery",
  "Make a dashboard for sales",
  "Design a one-page website for a dentist",
  "Generate a React component for a login form",
  "Make me a web page about cats",
  "Create a page for my restaurant",
  "Build a todo app with Next.js",
  "Build a todo app",
  "Build a Next.js landing page with Tailwind and animations",
  "Can you make this shorter? Then create a website with it.",
  "I need a website for my bakery",
  "Crée une page web pour ma boulangerie",
  "Fais-moi un site pour mon restaurant",
  "Génère un tableau de bord des ventes",
  "Crée une landing page pour un dentiste",
  "Crée une page de vente pour mon livre",
  "Peux-tu créer une appli de suivi des dépenses ?",
  "Je voudrais un site vitrine pour mon salon",
];

describe("detectBuildIntent", () => {
  it.each(TEXTS)("answers in the chat: %s", (text) => {
    expect(detectBuildIntent(text)).toBe(false);
  });

  it.each(PAGES)("builds: %s", (text) => {
    expect(detectBuildIntent(text)).toBe(true);
  });

  it("changes the creation that is already open", () => {
    expect(detectBuildIntent("Make the table wider", "page")).toBe(true);
    expect(detectBuildIntent("Rends la page plus claire", "page")).toBe(true);
    expect(detectBuildIntent("Make the report shorter", "document")).toBe(true);
    expect(detectBuildIntent("Make the report shorter", "page")).toBe(false);
    expect(detectBuildIntent("Create a report on remote work", "page")).toBe(false);
  });

  it("recognises what the app's own buttons send", () => {
    expect(detectBuildIntent("Refine the current page artifact.\nRegenerate only the hero section.")).toBe(true);
    const page = HOME_SUGGESTIONS.find((item) => item.label === "Create a page")!;
    expect(detectBuildIntent(`${page.draft}bees`)).toBe(true);
    expect(detectBuildIntent(`${FR[page.draft]}les abeilles`)).toBe(true);
    expect(STARTER_PROMPTS.filter(({ prompt }) => detectBuildIntent(prompt)).map(({ label }) => label)).toEqual(["Build a page"]);
  });

  it("handles no text", () => {
    expect(detectBuildIntent(null)).toBe(false);
    expect(detectBuildIntent("")).toBe(false);
  });
});

describe("asksForCanvas", () => {
  it.each(["Write a report on bees in the canvas", "Mets ce texte dans le Canvas", "Ouvre-le dans le canvas", "Use canvas"])(
    "opens the Canvas when asked: %s",
    (text) => {
      expect(asksForCanvas(text)).toBe(true);
      expect(detectBuildIntent(text)).toBe(true);
    },
  );

  it.each([
    "Show me how to draw a circle in canvas",
    "Create a circle in an HTML canvas",
    "What is the Business Model Canvas?",
  ])("leaves other canvases alone: %s", (text) => {
    expect(asksForCanvas(text)).toBe(false);
  });
});

describe("one rule for the server and the screen", () => {
  it.each(["src/app/api/chat/route.ts", "src/app/agent/page.tsx"])("%s uses it", (path) => {
    const source = readFileSync(path, "utf8");
    expect(source).toContain("detectBuildIntent(");
    expect(source).not.toMatch(/isLikely(Canvas|Code)|isCanvasBuildIntent|looksLikeCodeStream/);
  });
});
