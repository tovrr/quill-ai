import type { BuilderArtifact } from "@/lib/builder/artifacts";

/** "[Phone number]", "[Prix]": a fact to fill in (FACT_RULES). Not "[0]", "[A-Z]", "bg-[#fff]" or a Markdown link. */
const LABEL = /(?<![\w\]-])\[(\p{Lu}[\p{L}\d '’/.-]{2,60})\](?![(\w])/gu;
const NOT_A_LABEL = /^[A-Z]-[Zz]/;

function labelsOf(artifact: BuilderArtifact): Map<string, number> {
  const payload = artifact.payload as { html?: string; markdown?: string; files?: Record<string, string> };
  const text = payload.html ?? payload.markdown ?? Object.values(payload.files ?? {}).join("\n");
  const labels = new Map<string, number>();
  for (const [, label] of text.matchAll(LABEL)) {
    if (!NOT_A_LABEL.test(label)) labels.set(label.toLowerCase(), (labels.get(label.toLowerCase()) ?? 0) + 1);
  }
  return labels;
}

const total = (labels: Map<string, number>) => [...labels.values()].reduce((sum, count) => sum + count, 0);

/**
 * Whether a later pass has fewer labels than the version it improves. It sees only the last message:
 * it cannot know the fact, so the label was filled with a made-up one, or its section was dropped.
 * Only the number counts: a label may be reworded.
 */
export function losesLabels(before: BuilderArtifact, after: BuilderArtifact): boolean {
  return total(labelsOf(after)) < total(labelsOf(before));
}

/** The advice of the critic without the lines about labels: it often asks to put "actual data" in their place. */
export function withoutLabelRemarks(advice: string): string {
  return advice
    .split("\n")
    .filter((line) => !/placeholder/i.test(line) && ![...line.matchAll(LABEL)].some(([, label]) => !NOT_A_LABEL.test(label)))
    .join("\n");
}
