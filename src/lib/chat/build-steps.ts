import type { UIMessageChunk } from "ai";

/** The calls of the two-pass builder, by the name `runPass` gives them. */
export const BUILD_PASSES = ["draft", "second-draft", "restart", "critic", "rewrite", "repair", "quality-retry", "validation-repair"] as const;
export type BuildPass = (typeof BUILD_PASSES)[number];

const BUILD_STEP_TYPE = "data-build-step";

/** Said when a call of the builder really starts: it is never part of the answer, nor saved. */
export function buildStepChunk(pass: BuildPass, previousFailed: boolean) {
  return { type: BUILD_STEP_TYPE, data: { pass, previousFailed }, transient: true } as const satisfies UIMessageChunk;
}

/** The steps of the creation being made, the one in progress last. */
export type BuildProgress = {
  startedAt: number;
  steps: Array<{ pass: BuildPass; /** It was stopped, or gave nothing to use. */ failed: boolean }>;
};

/** The steps after a part of the stream: unchanged when the part is not a step that this page knows. */
export function withBuildStep(progress: BuildProgress | null, part: { type: string; data?: unknown }, now: number): BuildProgress | null {
  if (part.type !== BUILD_STEP_TYPE) return progress;
  const { pass: name, previousFailed } = (part.data ?? {}) as { pass?: unknown; previousFailed?: unknown };
  const pass = BUILD_PASSES.find((known) => known === name);
  if (!pass) return progress;
  const next = { pass, failed: false };
  // Every build starts with its draft: the steps of another one do not stay.
  if (!progress || pass === "draft") return { startedAt: now, steps: [next] };
  const done = progress.steps.map((step, i, all) => (i === all.length - 1 ? { ...step, failed: previousFailed === true } : step));
  return { ...progress, steps: [...done, next] };
}
