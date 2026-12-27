import { isUnreadableCreation, type BuilderArtifactType } from "@/lib/builder/artifacts";
import { asksForOne, asksForPart, detectBuildIntent, isAboutLastBuild, isRefineRequest } from "@/lib/chat/build-intent";
import { readSharedCreation } from "@/lib/chat/shared-creation";
import { BUILDER_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";

/** The builder answered, and what it wrote cannot be shown: the raw code would fill the chat. */
export const BUILD_FAILED_TEXT = BUILDER_INCOMPLETE_TEXT.error;

type Messages = ReadonlyArray<{ role: string; content: string }>;

const BUILDER_NOTICES: ReadonlySet<string> = new Set(Object.values(BUILDER_INCOMPLETE_TEXT));

/**
 * The kind of creation the last answer should have been, when it failed. The Canvas then holds
 * nothing, but "the page is blank" and "build it again" still ask for a new build.
 */
export function failedCreationType(messages: Messages): BuilderArtifactType | undefined {
  const before = beforeFailure(messages);
  return before && requestBefore(before).type;
}

/**
 * What to build when the last message is only about a build that failed: the request, then the
 * changes asked for while it kept failing. Null when the last message speaks for itself.
 */
export function failedBuildRequest(messages: Messages): string | null {
  const before = beforeFailure(messages);
  const last = messages.at(-1);
  if (!before || last?.role !== "user" || !isAboutLastBuild(last.content) || detectBuildIntent(last.content)) return null;
  const [request, ...changes] = requestBefore(before).asks;
  if (!request) return null;
  // A long request is cut, not the changes sent after it.
  const later = changes.join("\n").slice(-MAX_QUOTED_REQUEST / 2);
  return [request.slice(0, MAX_QUOTED_REQUEST - later.length), later].filter(Boolean).join("\n");
}

/** For an answer in the chat after a failed build: with that request left open, the model answers it instead. */
export function failedBuildNote(messages: Messages): string | null {
  if (!beforeFailure(messages)) return null;
  return "The previous build failed, and the user was told. Do not build it in this answer and do not write its code: answer their last message only.";
}

const MAX_QUOTED_REQUEST = 2_000;

/** For the builder: without it, "the page is blank" after a failed build gives a blank page. */
export function failedBuildPrompt(request: string): string {
  return [
    "The previous build failed and the user saw nothing of it. Their last message is about that failure: it does not describe what to build.",
    `Build in full what they asked for before it. A later line changes the lines above it, or replaces them: ${JSON.stringify(request)}`,
  ].join("\n");
}

/** The messages up to the failed build, with its answer when that is a creation; undefined when the last answer is no failure. */
function beforeFailure(messages: Messages): Messages | undefined {
  const at = messages.findLastIndex((message) => message.role === "assistant");
  if (at < 0) return undefined;
  const answer = messages[at].content;
  if (isUnreadableCreation(answer)) return messages.slice(0, at + 1);
  return BUILDER_NOTICES.has(answer.trim()) ? messages.slice(0, at) : undefined;
}

/**
 * "Build it again" and "it is blank" do not say what to build: look further back, through the builds
 * that failed in a row, up to the request that began them or the creation it was to change.
 */
function requestBefore(messages: Messages): { type: BuilderArtifactType; asks: string[] } {
  const asks: string[] = [];
  let brokenType: BuilderArtifactType | undefined;
  let hasOnlyFailed = true;
  const found = () => ({ type: brokenType ?? (/next\.?js/i.test(asks.join("\n")) ? "nextjs-bundle" : "page"), asks }) as const;
  for (const { role, content } of messages.toReversed()) {
    if (role === "assistant") {
      if (BUILDER_NOTICES.has(content.trim())) continue;
      const creation = readSharedCreation(content);
      if (creation && !isUnreadableCreation(content)) return { type: brokenType ?? creation.type, asks: [] };
      // "document" is also what a creation too broken to say its type gives.
      if (creation && creation.type !== "document") brokenType ??= creation.type;
      if (creation) continue;
      // "Which colour?": the message after it answers a question, it is not the request.
      if (asks.length > 0 && !content.trim().endsWith("?")) return found();
      if (asks.length > 0) continue;
      hasOnlyFailed = false;
    } else if (role === "user" && !isRefineRequest(content)) {
      const isRequest = detectBuildIntent(content) || (hasOnlyFailed && asksForOne(content) && !asksForPart(content));
      if (isRequest || (hasOnlyFailed && !isAboutLastBuild(content))) asks.unshift(content);
      if (isRequest) return found();
    }
  }
  return found();
}
