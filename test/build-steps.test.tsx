import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { BUILD_STEP_LABELS } from "@/components/agent/BuildSteps";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { buildStepChunk, withBuildStep, writtenSoFar, type BuildPass, type BuildProgress } from "@/lib/chat/build-steps";
import { KEEP_ALIVE_CHUNK } from "@/lib/chat/keep-alive";
import { FR } from "@/lib/i18n/fr";

const after = (...passes: Array<[BuildPass, boolean?]>) =>
  passes.reduce<BuildProgress | null>((progress, [pass, failed = false], i) => withBuildStep(progress, buildStepChunk(pass, failed), i), null);

const show = (progress: BuildProgress | null, text = "", isStreaming = true) =>
  renderToStaticMarkup(
    createElement(
      LocaleProvider,
      { messages: FR } as never,
      createElement(RealMessageBubble, {
        message: { id: "a", role: "assistant", parts: text ? [{ type: "text", text }] : [] } as UIMessage,
        isStreaming,
        buildProgress: progress,
      }),
    ),
  );

describe("withBuildStep", () => {
  it("adds each step, and keeps the time of the first", () => {
    expect(after(["draft"], ["critic"])).toEqual({ startedAt: 0, steps: [{ pass: "draft", failed: false }, { pass: "critic", failed: false }] });
  });

  it("says which step was stopped", () => {
    expect(after(["draft"], ["second-draft", true])?.steps.map((step) => step.failed)).toEqual([true, false]);
  });

  it("forgets the steps of an earlier creation", () => {
    expect(after(["draft"], ["critic"], ["draft"])).toEqual({ startedAt: 2, steps: [{ pass: "draft", failed: false }] });
  });

  it("ignores what is not a step it knows", () => {
    const progress = after(["draft"]);
    for (const part of [KEEP_ALIVE_CHUNK, { type: "data-build-step" }, { type: "data-build-step", data: null }, { type: "data-build-step", data: { pass: "toString" } }]) {
      expect(withBuildStep(progress, part, 9)).toBe(progress);
    }
  });

  it("is never part of the answer", () => expect(buildStepChunk("draft", false).transient).toBe(true));
});

describe("writtenSoFar", () => {
  const header = '<quill-artifact>{"artifactVersion":1,"artifact":{"type":"page","title":"Café Test","payload":{"html":"';

  it("counts every character, and speaks at most once per second", () => {
    const written = writtenSoFar(1_000);
    expect(written("abc", 0)?.data).toEqual({ title: null, characters: 3 });
    expect(written("defg", 999)).toBeNull();
    expect(written("h", 1_000)?.data.characters).toBe(8);
  });

  it("gives the title once it is whole, in pieces of one character", () => {
    const written = writtenSoFar(0);
    const titles = [...header].map((letter, i) => written(letter, i)?.data.title);
    expect(new Set(titles)).toEqual(new Set([null, "Café Test"]));
  });

  it("reads a very long answer quickly", () => {
    const written = writtenSoFar(0);
    const start = performance.now();
    for (let i = 0; i < 20_000; i++) written(" \n<quill-artifact>".repeat(10), i);
    written("x".repeat(5_000_000), 20_000);
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it("is never part of the answer", () => expect(writtenSoFar()("a", 0)?.transient).toBe(true));

  it("goes with the step in progress, and the title stays until a draft is written again", () => {
    const text = (title: string | null, characters: number) => ({ type: "data-build-text", data: { title, characters } });
    let progress = withBuildStep(after(["draft"]), text("Café Test", 900), 1);
    expect(progress).toMatchObject({ title: "Café Test", characters: 900 });
    progress = withBuildStep(progress, buildStepChunk("critic", false), 2);
    expect(progress?.characters).toBeUndefined();
    progress = withBuildStep(progress, text(null, 20), 3);
    expect(progress).toMatchObject({ startedAt: 0, title: "Café Test", characters: 20 });
    expect(withBuildStep(progress, buildStepChunk("restart", true), 4)?.title).toBeUndefined();
    expect(withBuildStep(progress, { type: "data-build-text", data: { title: 1, characters: "2" } }, 4)).toEqual(progress);
    expect(withBuildStep(null, text("Café Test", 1), 0)).toBeNull();
  });
});

describe("the steps in the chat", () => {
  it("shows the title and what is written", () => {
    const html = show({ startedAt: 0, title: "Café <b>Test</b>", characters: 12_400, steps: [{ pass: "draft", failed: false }] });
    expect(html).toContain("Café &lt;b&gt;Test&lt;/b&gt;");
    expect(html).toMatch(/12\s400 caractères écrits/);
    expect(show(after(["draft"]))).not.toContain("caractères");
  });

  it("shows them in French while the creation has no text yet", () => {
    const html = show(after(["draft"], ["critic"]));
    expect(html).toContain("Écriture de la première version");
    expect(html).toContain("Comparaison avec votre demande");
    expect(html).toContain("Terminé");
    expect(html).not.toContain("Non abouti");
  });

  it("does not say that a stopped step is done", () => {
    const html = show(after(["draft"], ["second-draft", true]));
    expect(html).toContain("Non abouti");
    expect(html).not.toContain("Terminé");
  });

  it("gives way to the answer, and never shows once it is over", () => {
    expect(show(after(["draft"]), "Bonjour")).not.toContain("Écriture de la première version");
    expect(show(after(["draft"]), "", false)).not.toContain("Écriture de la première version");
    expect(show(null)).not.toContain("role=\"status\"");
  });

  it("has a French text for every step", () => {
    for (const label of Object.values(BUILD_STEP_LABELS)) expect(FR[label as keyof typeof FR]).toBeTruthy();
  });
});
