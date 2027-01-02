import type { UIMessageChunk } from "ai";
import { unfinishedTitle } from "@/lib/builder/creation-stream";

/** The calls of the two-pass builder, by the name `runPass` gives them. */
export const BUILD_PASSES = ["draft", "second-draft", "restart", "critic", "rewrite", "repair", "quality-retry", "validation-repair"] as const;
export type BuildPass = (typeof BUILD_PASSES)[number];

const BUILD_STEP_TYPE = "data-build-step";
const BUILD_TEXT_TYPE = "data-build-text";

/** Said when a call of the builder really starts: it is never part of the answer, nor saved. */
export function buildStepChunk(pass: BuildPass, previousFailed: boolean) {
  return { type: BUILD_STEP_TYPE, data: { pass, previousFailed }, transient: true } as const satisfies UIMessageChunk;
}

/** The title comes before the content: it is looked for in the start of the text only. */
const TITLE_WITHIN = 4_000;
const SAY_EVERY_MS = 1_000;

/** Reads what a call writes, piece by piece. Gives what to say of it, at most once per second. */
export function writtenSoFar(everyMs = SAY_EVERY_MS) {
  let start = "";
  let characters = 0;
  let title: string | null = null;
  let saidAt = -Infinity;
  return (piece: string, now: number) => {
    characters += piece.length;
    if (start.length < TITLE_WITHIN) start += piece.slice(0, TITLE_WITHIN - start.length);
    if (now - saidAt < everyMs) return null;
    saidAt = now;
    title ??= unfinishedTitle(start);
    return { type: BUILD_TEXT_TYPE, data: { title, characters }, transient: true } as const satisfies UIMessageChunk;
  };
}

/** The steps of the creation being made, the one in progress last. */
export type BuildProgress = {
  startedAt: number;
  /** The title of the creation, once it is written. */
  title?: string;
  /** What the step in progress has written. */
  characters?: number;
  steps: Array<{ pass: BuildPass; /** It was stopped, or gave nothing to use. */ failed: boolean }>;
};

/** The steps after a part of the stream: unchanged when the part is not a step that this page knows. */
export function withBuildStep(progress: BuildProgress | null, part: { type: string; data?: unknown }, now: number): BuildProgress | null {
  if (part.type === BUILD_TEXT_TYPE && progress) {
    const { title, characters } = (part.data ?? {}) as { title?: unknown; characters?: unknown };
    return {
      ...progress,
      title: typeof title === "string" ? title : progress.title,
      characters: typeof characters === "number" ? characters : progress.characters,
    };
  }
  if (part.type !== BUILD_STEP_TYPE) return progress;
  const { pass: name, previousFailed } = (part.data ?? {}) as { pass?: unknown; previousFailed?: unknown };
  const pass = BUILD_PASSES.find((known) => known === name);
  if (!pass) return progress;
  const next = { pass, failed: false };
  // Every build starts with its draft: the steps of another one do not stay.
  if (!progress || pass === "draft") return { startedAt: now, steps: [next] };
  const done = progress.steps.map((step, i, all) => (i === all.length - 1 ? { ...step, failed: previousFailed === true } : step));
  // A draft written again gives its own title.
  const title = pass === "second-draft" || pass === "restart" ? undefined : progress.title;
  return { startedAt: progress.startedAt, title, steps: [...done, next] };
}
