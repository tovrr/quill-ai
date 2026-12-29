import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asksForCanvas, asksForTextInCanvas, detectBuildIntent } from "@/lib/chat/build-intent";
import { STARTER_PROMPTS } from "@/components/HeroInput";
import { HOME_SUGGESTIONS } from "@/components/agent/ChatHome";
import { FR } from "@/lib/i18n/fr";
import { DEFECTS, EDITS, FOR_THE_CANVAS, NOT_DEFECTS, NOT_EDITS, NOT_FOR_THE_CANVAS, PAGES, TEXTS } from "./helpers/build-intent-sentences";

describe("detectBuildIntent", () => {
  it.each(TEXTS)("answers in the chat: %s", (text) => {
    expect(detectBuildIntent(text)).toBe(false);
  });

  it.each(PAGES)("builds: %s", (text) => {
    expect(detectBuildIntent(text)).toBe(true);
  });

  it.each(EDITS)("changes the open page: %s", (text) => {
    expect(detectBuildIntent(text, "page")).toBe(true);
    expect(detectBuildIntent(text)).toBe(false);
  });

  it.each(NOT_EDITS)("leaves the open page alone: %s", (text) => {
    expect(detectBuildIntent(text, "page")).toBe(false);
  });

  it.each(DEFECTS)("repairs the open page or app: %s", (text) => {
    expect(detectBuildIntent(text, "page")).toBe(true);
    expect(detectBuildIntent(text, "nextjs-bundle")).toBe(true);
    expect(detectBuildIntent(text, "document")).toBe(false);
    expect(detectBuildIntent(text)).toBe(false);
  });

  it.each(NOT_DEFECTS)("sees no problem to repair: %s", (text) => {
    expect(detectBuildIntent(text, "page")).toBe(false);
  });

  it("changes the creation that is already open", () => {
    expect(detectBuildIntent("Make the table wider", "page")).toBe(true);
    expect(detectBuildIntent("Rends la page plus claire", "page")).toBe(true);
    expect(detectBuildIntent("Make the report shorter", "document")).toBe(true);
    expect(detectBuildIntent("Make the report shorter", "page")).toBe(false);
    expect(detectBuildIntent("Create a report on remote work", "page")).toBe(false);
    for (const edit of [
      "Make the header bigger",
      "Change the button color to red",
      "Add a contact form",
      "Change la couleur du titre",
      "Ajoute une section avec les horaires",
    ]) {
      expect(detectBuildIntent(edit, "page"), edit).toBe(true);
      expect(detectBuildIntent(edit), edit).toBe(false);
    }
    expect(detectBuildIntent("How do I change the button color?", "page")).toBe(false);
    expect(detectBuildIntent("Thanks, what is the capital of Japan?", "page")).toBe(false);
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

describe("asksForTextInCanvas", () => {
  it.each([
    "Build an expense tracker app in the canvas",
    "Create a React dashboard app with auth UI and preview it live in canvas",
    "Crée une appli de recettes dans le canvas",
    "Fais un site pour mon club dans le Canvas",
    "Use the canvas to build a to-do app",
    "Build an expense tracker app",
    "Please build me a simple website for my club in the canvas",
    "Can you create a quiz app that keeps the score in the canvas?",
    "I want a recipe app in the canvas",
    "Crée un site moderne pour mon restaurant dans le canvas",
    "Build a login form in React in the canvas",
    "Build an expense tracker app. Show it in the canvas",
  ])("%s asks for no text there", (text) => {
    expect(asksForTextInCanvas(text)).toBe(false);
  });

  it.each([
    "Write a report on bees in the canvas",
    "Écris un article sur React dans le canvas",
    "Write my landing page copy in the canvas",
    "Create a report about dashboard apps in the canvas",
    "Crée un cahier des charges pour mon appli dans le canvas",
    "Create a user guide for my app in the canvas",
    "Mets ce texte dans le canvas",
    ...["Give me", "Make", "Prepare", "Generate", "Write", "Create", "I need", "I want"].map((verb) => `${verb} a plan to build a website in the canvas`),
    "Rédige un plan pour créer un site dans le canvas",
    "Prépare un plan pour créer un site dans le canvas",
    "Fais-moi un plan pour créer un site dans le canvas",
    "Rédige un guide pour créer une landing page dans le canvas",
    "Rédige les étapes pour créer une appli dans le canvas",
    "Rédige une proposition pour créer une appli pour notre client dans le canvas",
    "Rédige un devis pour créer un site web dans le canvas",
    "Fais un plan d'application web dans le canvas",
    "Create a one-page summary of this in the canvas",
    "Create an app specification in the canvas",
    "Create an app launch plan in the canvas",
    "Create a website requirements document in the canvas",
    "Create a report and a landing page in the canvas",
    "Make a page of notes in the canvas",
  ])("%s asks for a text there", (text) => {
    expect(asksForTextInCanvas(text)).toBe(true);
  });
});

describe("asksForCanvas", () => {
  it.each([...FOR_THE_CANVAS, "Write a report on bees in the canvas", "Mets ce texte dans le Canvas", "Ouvre-le dans le canvas", "Use canvas", "Write it in canvas", "Put it in the canvas, not in the chat"])(
    "opens the Canvas when asked: %s",
    (text) => {
      expect(asksForCanvas(text)).toBe(true);
      expect(detectBuildIntent(text)).toBe(true);
    },
  );

  it.each([
    ...NOT_FOR_THE_CANVAS,
    "Show me how to draw a circle in canvas",
    "Create a circle in an HTML canvas",
    "What is the Business Model Canvas?",
    "Don't put this in the canvas",
    "Ne mets pas ce texte dans le Canvas",
    "Mets pas ça dans le canvas",
    "Put it in the chat, not in the canvas",
    "Create an oil painting on canvas",
    "Use canvas to draw a chart",
  ])("leaves other canvases alone: %s", (text) => {
    expect(asksForCanvas(text)).toBe(false);
  });
});

describe("one rule for the server and the screen", () => {
  it.each([
    ["src/app/api/chat/route.ts", "decideCanvasIntent("],
    ["src/lib/chat/canvas-intent.ts", "detectBuildIntent("],
    ["src/app/agent/page.tsx", "detectBuildIntent("],
  ])("%s uses it", (path, call) => {
    const source = readFileSync(path, "utf8");
    expect(source).toContain(call);
    expect(source).not.toMatch(/isLikely(Canvas|Code)|isCanvasBuildIntent|looksLikeCodeStream/);
  });
});
