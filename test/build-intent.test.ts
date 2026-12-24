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
  "Fais un résumé de ce site",
  "I need help with my website",
  "I like the app",
  "I want the app to be faster",
  "J'ai fait un site",
  "J’ai déjà construit une page web",
  "I build websites for a living",
  "Make sure the app works",
  "Create an application letter for a job",
  "Fais une application concrète de ce théorème",
  "Give me tips on how to build a website",
  "Don't create a page, just answer",
  "Create an oil painting on canvas",
  "Generate a table comparing React and Vue",
  "Change the button color to red",
  "Fais une liste de sites pour apprendre le néerlandais",
  "Fais-moi un résumé de cette page",
  "Fais une analyse du site de mon concurrent",
  "Fais le point sur mon application",
  "Fais une comparaison entre deux applis de budget",
  "J'ai besoin d'aide avec mon site",
  "J'ai besoin d'un avis sur mon site",
  "Je veux améliorer mon site",
  "Je voudrais comprendre comment marche une appli",
  "On a créé une appli l'an dernier",
  "Mon frère fait des sites web",
  "Il faut que je fasse un site, par où commencer ?",
  "Est-ce que je peux créer un site gratuitement ?",
  "Peux-tu m'expliquer comment créer une page web ?",
  "Crée un titre pour mon site",
  "Crée une description pour ma page Facebook",
  "Crée un mot de passe pour mon site",
  "Crée un nom pour mon appli",
  "Génère des idées de site",
  "Génère une lettre pour ma demande d'application",
  "Rédige un texte pour mon site",
  "Fais un devis pour un site web",
  "Fais un cahier des charges pour une appli",
  "Fais un plan de site",
  "I want to improve my website",
  "I need advice on my app",
  "I need feedback about a landing page",
  "I want to know how websites work",
  "My friend made a website",
  "We build apps in Python",
  "They make websites",
  "Can you make a list of apps for runners?",
  "Make a logo idea for my app",
  "Create a name for my app",
  "Create a password for my site",
  "Create a privacy policy for my website",
  "Create a marketing plan for my app",
  "Create an app description",
  "Create an app review",
  "Create website copy",
  "Generate ideas for a website",
  "Generate alt text for my page",
  "Make this page of my essay shorter",
  "Make a decision about the site",
  "Make sure my website is secure",
  "Make sense of this dashboard",
  "Design a workout plan",
  "Develop an argument about websites",
  "Develop a strategy for the app",
  "Code review: is this fine?",
  "Build a budget for a new site",
  "Is it hard to build an app?",
  "Should I create a website?",
  "Why do people build websites?",
  "Create a SQL query for the users table",
  "Create a function that sorts a list",
  "Make a table in Markdown of EU capitals",
  "Create a study card on photosynthesis",
  "Fais un tableau des prix",
  "Fais un jeu de mots",
  "Create a design brief for a website",
  "Create a user story for the login page",
  "Create test cases for a login page",
  "Create a cover letter for a web design job",
  "Create a one line summary",
  "Crée un tableau comparatif des sites de voyage",
  "I built a website last year",
  "We create websites for bakeries",
  "I need my website fixed",
  "I want my website to load faster",
  "Je veux mon site plus rapide",
  "Je veux que mon site soit plus rapide",
  "I would like to improve the website",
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
  "I'd like a website for my band",
  "Build a website that explains how to bake bread",
  "Create a page about how to bake bread",
  "Crée une page qui explique comment faire du pain",
  "fait moi un site pour mon garage",
  "Build my website",
  "Create a login form in React",
  "Create a React login form",
  "Design a pricing table in Tailwind",
  "Crée un formulaire de connexion en React",
  "Fais un site web",
  "Fais-moi une appli de recettes",
  "Fais moi une page web sur les chats",
  "Peux-tu me faire un site pour mon salon ?",
  "Pourrais-tu créer une landing page ?",
  "J'aimerais que tu crées un site pour ma pizzeria",
  "Je veux un site pour ma pizzeria",
  "Il me faut une page d'accueil",
  "J'ai besoin d'un site pour mon club",
  "J'ai besoin d'une appli de suivi",
  "Développe une application web de gestion de stock",
  "Développe-moi un petit site vitrine",
  "Conçois un dashboard pour les ventes",
  "Construis une page de vente",
  "Génère une page HTML avec un compteur",
  "Crée un site qui explique comment recycler",
  "Crée un beau site moderne et sombre",
  "Crée une page pour vendre mes bijoux",
  "Crée-moi un composant React de calendrier",
  "Code une page web avec un formulaire",
  "Can you build me a website?",
  "Could you create a landing page for my dentist?",
  "Please make a simple website",
  "I want you to build a website for my shop",
  "I want to build a website for my shop",
  "I need a landing page",
  "We need a dashboard for sales",
  "Let's build a web app",
  "Build an app that tracks water",
  "Build me an app to track habits",
  "Create a responsive HTML page with a hero section",
  "Create a modern dark website for a gym",
  "Make an interactive web page explaining gravity",
  "Design a homepage for a law firm",
  "Design a UI for a music player",
  "Generate a Next.js app with a blog",
  "Develop a small web app for notes",
  "Code a landing page",
  "Rebuild the landing page with more contrast",
  "Redesign my website",
  "Create a contact form with HTML",
  "Build a navbar using Tailwind",
  "Make a calculator in React",
  "Build a snake game with HTML and JavaScript",
  "Create a website, and make it blue",
  "Create a portfolio website that shows how I work",
  "Can we build a website?",
  "Could we make a landing page?",
  "Can I create a website here?",
  "May I create a website?",
  "Shall we design a landing page?",
  "Pourrait-on créer un site web ?",
  "Est-ce possible ? On peut créer un site ?",
  "Pourrais-je créer une page web ?",
  "I want my own website",
  "Je veux mon site web",
  "I need the landing page for my shop",
  "Je voudrais mon propre site",
  "We need our own dashboard",
  "I want my own app to sell candles",
];

// Said while a page is open: each one changes it, or is another question.
const EDITS = [
  "Rends le bouton plus gros",
  "Mets le titre en rouge",
  "Supprime le menu",
  "Remplace l'image par un dégradé",
  "Agrandis la police",
  "Ajoute un bouton de contact",
  "Add a footer",
  "Remove the pricing section",
  "Fix the header",
  "Increase the font size",
  "Make the colors warmer",
  "Center the title",
  "Translate the page into French",
  "Change the background to blue",
];

const NOT_EDITS = [
  "Merci !",
  "Explique la photosynthèse",
  "What does the header do?",
  "Pourquoi le titre est rouge ?",
  "Write a poem about autumn",
  "Résume la réunion",
  "Make a list of 10 fruits",
  "Fais un résumé de ce texte",
  "Don't change the header",
  "Add 5 and 7",
  "Compare the two prices",
];

const FOR_THE_CANVAS = [
  "Écris une histoire dans le canvas",
  "Mets-le dans le canvas",
  "Affiche le rapport dans Canvas",
  "Show the plan in the canvas",
  "Can you put that in canvas?",
  "Open this in the canvas please",
  "Utilise le canvas",
  "Write a report that is not too long in the canvas",
  "Fais-moi un tableau comparatif dans le canvas",
  "Write a poem without rhymes in the canvas",
  "Écris un texte pas trop long dans le canvas",
  "Mets-le dans le canvas, pas dans le chat",
  "Put it in the canvas, don't use the chat",
  "Don't worry. Put it in the canvas",
  "Not in the chat, put it in the canvas",
];

const NOT_FOR_THE_CANVAS = [
  "N'ouvre pas le canvas",
  "N'écris pas dans le canvas",
  "Réponds dans le chat, pas dans le canvas",
  "Do not open this in the canvas",
  "Never write in the canvas",
  "Answer without the canvas",
  "Print my photo on canvas",
  "Create a business model canvas",
  "Fais un business model canvas pour ma boutique",
  "Fais une peinture sur toile (canvas)",
  "Buy canvas shoes",
  "I don't want you to put this in the canvas",
  "Don't write it or put it in the canvas",
  "Écris ceci sans utiliser le canvas",
  "Sans utiliser le canvas, écris un poème",
  "Write a poem without using the canvas",
  "Write this without opening it in the canvas",
  "Je ne veux pas que tu mettes ce texte dans le canvas",
  "Je ne veux pas voir ce texte, écris-le hors du chat mais pas dans le canvas",
  "I can't open this in the canvas",
];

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
  it.each(["src/app/api/chat/route.ts", "src/app/agent/page.tsx"])("%s uses it", (path) => {
    const source = readFileSync(path, "utf8");
    expect(source).toContain("detectBuildIntent(");
    expect(source).not.toMatch(/isLikely(Canvas|Code)|isCanvasBuildIntent|looksLikeCodeStream/);
  });
});
