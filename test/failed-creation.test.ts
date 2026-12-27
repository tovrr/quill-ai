import { describe, expect, it } from "vitest";
import { BUILDER_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { BUILD_FAILED_TEXT, failedBuildPrompt, failedBuildRequest, failedCreationType } from "@/lib/chat/failed-creation";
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

  it("gives nothing for any other last answer", () => {
    expect(failedCreationType([])).toBeUndefined();
    expect(failedCreationType([user("Hi"), assistant("Hello")])).toBeUndefined();
    expect(failedCreationType([user("Build it"), assistant(BROKEN), user("why?"), assistant("Because.")])).toBeUndefined();
  });
});

describe("failedBuildRequest", () => {
  const failed = assistant(BUILD_FAILED_TEXT);
  const request = user('Build a Next.js page for "Bees"');

  it("gives the request when the last message is only about the failure", () => {
    for (const text of ["The page is blank", "Build it again", "It does not work", "La page est vide"]) {
      expect(failedBuildRequest([request, failed, user(text)])).toBe(request.content);
      expect(failedBuildRequest([request, failed, user("Try again"), failed, user(text)])).toBe(request.content);
      expect(failedBuildRequest([request, assistant(BROKEN), user(text)])).toBe(request.content);
    }
    expect(failedBuildPrompt(request.content)).toContain(JSON.stringify(request.content));
  });

  it("gives the latest request, even one the word rule does not know", () => {
    const game = "Do something fun about cats";
    expect(detectBuildIntent(game)).toBe(false);
    expect(failedBuildRequest([request, failed, user(game), failed, user("The page is blank")])).toBe(game);
  });

  it.each([
    "Build a landing page for a dentist instead",
    "Create a portfolio for a photographer",
    "Make a snake game",
    "Do a page about cats instead",
    "Do something fun about cats",
  ])("leaves a new request as it is: %s", (text) => {
    expect(failedBuildRequest([request, failed, user(text)])).toBeNull();
  });

  it("gives nothing without a failure, or when a readable creation was being changed", () => {
    const page = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","payload":{"html":"<!doctype html><html><body><h1>Bees</h1></body></html>"}}}</quill-artifact>';
    expect(failedBuildRequest([request, assistant("Hello"), user("The page is blank")])).toBeNull();
    expect(failedBuildRequest([request, assistant(page), failed, user("Try again")])).toBeNull();
    expect(failedBuildRequest([request])).toBeNull();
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
