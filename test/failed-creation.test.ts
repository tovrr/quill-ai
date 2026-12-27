import { describe, expect, it } from "vitest";
import { BUILDER_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { BUILD_FAILED_TEXT, failedBuildPrompt, failedBuildRequest, failedCreationType, withClosedBuild } from "@/lib/chat/failed-creation";
import { detectBuildIntent } from "@/lib/chat/build-intent";

const user = (content: string) => ({ role: "user", content });
const assistant = (content: string) => ({ role: "assistant", content });
const BROKEN = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"nextjs-bundle","payload":{"files":{"app/page.tsx":12}}}}</quill-artifact>';

describe("failedCreationType", () => {
  it("gives the kind of a creation that cannot be read", () => {
    expect(failedCreationType([user("Build it"), assistant(BROKEN), user("page is blank")])).toBe("nextjs-bundle");
  });

  it("gives the kind that was asked for after a failed build", () => {
    for (const text of [BUILD_FAILED_TEXT, BUILDER_INCOMPLETE_TEXT.length]) {
      expect(failedCreationType([user("Build a Next.js app"), assistant(text), user("again")])).toBe("nextjs-bundle");
      expect(failedCreationType([user("Build a React landing page"), assistant(text), user("again")])).toBe("react-app");
      expect(failedCreationType([user("Build a landing page"), assistant(text)])).toBe("page");
    }
  });

  it("keeps the kind after several failed builds in a row", () => {
    const failed = assistant(BUILD_FAILED_TEXT);
    const again = user("Build it again");
    const next = [user("Build a Next.js app"), failed];
    expect(failedCreationType([...next, again, failed, again])).toBe("nextjs-bundle");
    expect(failedCreationType([...next, again, failed, user("The page is blank"), failed, again])).toBe("nextjs-bundle");
    expect(failedCreationType([...next, user("Build a landing page"), failed, again, failed, again])).toBe("page");
  });

  it("keeps the kind of the creation that a failed build was to change", () => {
    const messages = [user("Build it"), assistant(BROKEN), user("Build it again"), assistant(BUILD_FAILED_TEXT), user("Try again")];
    expect(failedCreationType(messages)).toBe("nextjs-bundle");
  });

  it("looks past a creation too broken to say its type", () => {
    const messages = [user("Build a Next.js app"), assistant('<quill-artifact>{"artifactVersion":1,'), user("Try again"), assistant(BUILD_FAILED_TEXT)];
    expect(failedCreationType(messages)).toBe("nextjs-bundle");
    expect(failedCreationType(messages.slice(0, 2))).toBe("nextjs-bundle");
  });

  it("keeps the kind when a change was asked for after a failure", () => {
    const failed = assistant(BUILD_FAILED_TEXT);
    expect(failedCreationType([user("Build a Next.js app"), failed, user("Make the title blue"), failed])).toBe("nextjs-bundle");
  });

  it("gives nothing for any other last answer", () => {
    expect(failedCreationType([])).toBeUndefined();
    expect(failedCreationType([user("Hi"), assistant("Hello")])).toBeUndefined();
    expect(failedCreationType([user("Build it"), assistant(BROKEN), user("why?"), assistant("Because.")])).toBeUndefined();
  });
});

describe("failedBuildRequest", () => {
  const FAILED = BUILD_FAILED_TEXT;
  const BEES = 'Build a Next.js page for "Bees"';
  const PAGE = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","payload":{"html":"<!doctype html><html><body><h1>Bees</h1></body></html>"}}}</quill-artifact>';
  const about = (last: string): [string[], string] => [[BEES, FAILED, last], BEES];
  const alone = (last: string): [string[], null] => [[BEES, FAILED, last], null];

  // Each row: the messages, user first and then in turn, and the request given to the builder.
  it.each<[string[], string | null]>([
    // Only about the failure.
    about("The page is blank"),
    about("Build it again"),
    about("It does not work"),
    about("La page est vide"),
    about("The page is blank. Please fix it."),
    about("It does not work, thanks"),
    about("Build it again. It is blank."),
    about("La page est vide. Corrige-la stp"),
    [[BEES, FAILED, "Try again", FAILED, "The page is blank"], BEES],
    [[BEES, BROKEN, "The page is blank"], BEES],
    // A new request speaks for itself.
    alone("Build a landing page for a dentist instead"),
    alone("Create a portfolio for a photographer"),
    alone("Make a snake game"),
    alone("Do a page about cats instead"),
    alone("Do something fun about cats"),
    alone("Make a snake game. When the screen is empty, show a score"),
    alone("Create a portfolio for a photographer. My old site is broken"),
    alone("Make me a snake game, my old one is broken"),
    alone("Je veux un jeu de serpent. Mon ancien jeu ne marche pas"),
    alone(`The page is blank. ${"The menu is broken. ".repeat(10)}`),
    alone("Snake game with an empty screen at the start"),
    alone("Portfolio site for a photographer, my old site is broken"),
    alone("Un jeu de serpent avec un écran vide au début"),
    alone("Bug tracker page"),
    alone("Blank page template"),
    alone("A 404 error page"),
    alone("Page d'erreur personnalisée"),
    // Reports as people word them.
    ...[
      "You gave me a blank page",
      "Got a blank page instead",
      "JavaScript errors on the page",
      "Same error on the page",
      "Blank page issue",
      "Une page blanche s'affiche",
      "Same problem, the page is blank",
      "Unfortunately the page is blank",
      "Hmm, blank page",
      "I only get an error page",
      "Error page again",
      "An error page",
      "404 error page",
      "Dentist site with a blank page",
      "Dentist site for my clinic, still blank",
      "Site with errors",
      "The game with the empty screen again",
      "Same game with a blank screen",
      "My app for the clinic, the screen is blank",
      "Blank page after loading",
      "Console shows errors on the page",
      "Tried twice, the page is blank",
      "J'ai une page d'erreur",
      "Toujours une page vide",
      "Même problème, la page est vide",
      "Rien ne s'affiche sur la page",
      "Écran blanc",
      "Page d'erreur 404",
    ].map(about),
    about("Dentist page blank"),
    about("White screen on my phone"),
    about("Blank page every time"),
    about("Page d'erreur"),
    about("The menu is there but the page is blank"),
    about("I clicked the button and the page is blank"),
    about("Blank page"),
    about("Blank screen again"),
    about("Page still blank"),
    about("Page blanche"),
    about("Still getting a blank page"),
    about("Lots of errors on the page"),
    about("Page not loading"),
    about("Hello? The page is blank"),
    about("Bonjour, la page est vide"),
    about("The page is blank, please fix it"),
    about("When I click, nothing happens"),
    about("Why is the page blank?"),
    about("Still blank"),
    about("Blank page with errors"),
    about("I see a page with an empty screen"),
    about("The title is fixed but the page is blank"),
    // The request is found by its place, whatever its words.
    [["Build a website for my bakery. My current site is broken.", FAILED, "The page is blank"], "Build a website for my bakery. My current site is broken."],
    [["Build a web app to track bugs in my projects", FAILED, "The page is blank"], "Build a web app to track bugs in my projects"],
    [["Hi", "Hello", "Something fun about cats", FAILED, "The page is blank"], "Something fun about cats"],
    [[BEES, FAILED, "Why?", "Because.", "Build it again", FAILED, "The page is blank"], BEES],
    // The latest request, and the changes sent after it.
    [[BEES, FAILED, "Build a landing page for a bee store", FAILED, "The page is blank"], "Build a landing page for a bee store"],
    [[BEES, FAILED, "Make a snake game", FAILED, "The page is blank"], "Make a snake game"],
    [[BEES, FAILED, "Create a portfolio for a photographer", FAILED, "Try again"], "Create a portfolio for a photographer"],
    [[BEES, FAILED, "Make the title blue", FAILED, "Try again"], `${BEES}\nMake the title blue`],
    [[BEES, FAILED, "Make a game with a menu", FAILED, "Try again"], "Make a game with a menu"],
    // Asking for "a" something starts again from there, even for a part: the old request never covers a new one.
    ...["I want a contact form too", "Make a bigger title", "Make a color picker", "Make a link shortener", "Make a form builder", "Make a menu for my restaurant"].map((request): [string[], string] => [
      [BEES, FAILED, request, FAILED, "The page is blank"],
      request,
    ]),
    [["Write a poem about cats", "Meow. Another one?", "Yes", "Meow meow. Another?", "Portfolio for a photographer", FAILED, "Try again"], "Portfolio for a photographer"],
    // No failure, or a readable creation was being changed.
    [[BEES, "Hello", "The page is blank"], null],
    [[BEES, PAGE, "Make the title blue", FAILED, "Try again"], null],
    [[BEES], null],
  ])("%j", (texts, expected) => {
    expect(failedBuildRequest(texts.map((text, index) => (index % 2 === 0 ? user(text) : assistant(text))))).toBe(expected);
  });

  it("keeps the changes sent after a long request", () => {
    const request = failedBuildRequest([user(`Build a page. ${"x".repeat(5_000)}`), assistant(FAILED), user("Make the title blue"), assistant(FAILED), user("Try again")]);
    expect(request).toHaveLength(2_001);
    expect(request).toMatch(/^Build a page\..*\nMake the title blue$/s);
  });

  it("is not answered in the chat in place of the last message", () => {
    const [request, last] = [BEES, "Make a snake game"].map((content) => ({ role: "user" as const, content }));
    const closed = withClosedBuild([request, last], [user(BEES), assistant(FAILED), user("Make a snake game")]);
    expect(closed).toEqual([request, { role: "assistant", content: expect.stringContaining("This request is closed") }, last]);
    expect(withClosedBuild([request, last], [user(BEES), assistant("Hello"), user("Make a snake game")])).toEqual([request, last]);
    expect(withClosedBuild([last], [user(BEES), assistant(FAILED), user("Make a snake game")])).toEqual([last]);
  });

  it.each([
    [BUILDER_INCOMPLETE_TEXT.length, "Nothing was built: the result was too long to finish."],
    [BUILDER_INCOMPLETE_TEXT["content-filter"], "Nothing was built: the AI provider's safety filter stopped it."],
    [BUILDER_INCOMPLETE_TEXT.error, "Nothing was built: a technical problem interrupted it."],
    [BROKEN, "Nothing was built: the result could not be read."],
  ])("is closed with the reason the user read: %s", (notice, reason) => {
    const context = [BEES, "Why?"].map((content) => ({ role: "user" as const, content }));
    expect(withClosedBuild(context, [user(BEES), assistant(notice), user("Why?")])[1]).toEqual({
      role: "assistant",
      content: `${reason} This request is closed. What would you like to do next?`,
    });
  });

  it("is quoted to the builder", () => {
    expect(failedBuildPrompt(BEES)).toContain(JSON.stringify(BEES));
  });
});

describe("a request about the creation of this chat", () => {
  it.each(["Build it again", "build it again please", "Try again", "Rebuild it", "Please make the page again.", "Refais-la", "refais la page", "Recommence", "réessaie !"])(
    "%s builds again, only when there is one",
    (text) => {
      expect(detectBuildIntent(text, "nextjs-bundle")).toBe(true);
      expect(detectBuildIntent(text)).toBe(false);
    },
  );

  it.each(["Tell me again how it works", "Don't build it again", "I tried it again and it was fine", "Recommence à m'expliquer le SEO"])("%s does not", (text) => {
    expect(detectBuildIntent(text, "nextjs-bundle")).toBe(false);
  });
});

describe("projects the builder did not get", () => {
  it.each([
    "Create a Next.js to-do list app with Tailwind",
    "Create a to-do list app",
    "Build a Next.js pricing page with three plans",
    "Build a small Next.js pricing page",
  ])("%s", (text) => expect(detectBuildIntent(text)).toBe(true));

  it.each(["Write my to-do list for Monday", "How do I build a Next.js pricing page?"])("%s stays in the chat", (text) => {
    expect(detectBuildIntent(text)).toBe(false);
  });
});
