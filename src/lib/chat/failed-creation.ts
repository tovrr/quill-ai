import type { ModelMessage } from "ai";
import { isUnreadableCreation, type BuilderArtifactType } from "@/lib/builder/artifacts";
import { asksForChange, asksForNewThing, asksForOne, detectBuildIntent, isAboutLastBuild, isRefineRequest } from "@/lib/chat/build-intent";
import { readSharedCreation } from "@/lib/chat/shared-creation";
import { BUILDER_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { withoutFilesNote } from "@/lib/chat/saved-files";

/** The builder answered, and what it wrote cannot be shown: the raw code would fill the chat. */
export const BUILD_FAILED_TEXT = BUILDER_INCOMPLETE_TEXT.error;

type Messages = ReadonlyArray<{ role: string; content: string }>;

const BUILDER_NOTICES: ReadonlySet<string> = new Set(Object.values(BUILDER_INCOMPLETE_TEXT));

/** The notice of a failed build, or null. A note about attached files can follow it. */
function builderNotice(answer: string): string | null {
  const text = withoutFilesNote(answer).trim();
  return BUILDER_NOTICES.has(text) ? text : null;
}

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

/**
 * What the next creation is, to choose its type: the last message, with the failed request before it
 * when it only changes that request or speaks of the failure (`isAfterFailure`). Null when what failed
 * was a change to a creation: that one keeps its type.
 */
export function requestForType(messages: Messages): { text: string; isAfterFailure: boolean } | null {
  const last = messages.at(-1)?.content ?? "";
  const before = beforeFailure(messages);
  if (!before || detectBuildIntent(last) || (asksForNewThing(last) && !ADDS.test(last))) return { text: last, isAfterFailure: false };
  const { asks, isChange } = requestBefore(before);
  return isChange ? null : { text: [...asks, last].join("\n"), isAfterFailure: true };
}

/** "I want a tracker too": one more part of what was asked for. */
const ADDS = /(?<!\p{L})(?:too|also|as well|aussi|en plus|[ée]galement)(?!\p{L})/iu;

/** The reason the user read, without the advice on what to select, and an end to the request. */
function closedBuildText(answer: string): string {
  const reason = builderNotice(answer)?.split(". ")[0] ?? "Nothing was built: the result could not be read";
  return `${reason}. This request is closed. What would you like to do next?`;
}

/**
 * For an answer in the chat. The model does not see the notice of a failed build, so the request
 * looks unanswered, and it answers that one instead of the last message. A short answer closes it.
 */
export function withClosedBuild(context: ModelMessage[], messages: Messages): ModelMessage[] {
  if (!beforeFailure(messages) || context.at(-1)?.role !== "user" || context.at(-2)?.role !== "user") return context;
  const answer = messages.findLast((message) => message.role === "assistant")?.content ?? "";
  return context.toSpliced(-1, 0, { role: "assistant", content: closedBuildText(answer) });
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
  return builderNotice(answer) ? messages.slice(0, at) : undefined;
}

/**
 * "Build it again" and "it is blank" do not say what to build: look further back, through the builds
 * that failed in a row, up to the request that began them or the creation it was to change.
 */
function requestBefore(messages: Messages): { type: BuilderArtifactType; asks: string[]; isChange?: boolean } {
  const asks: string[] = [];
  let brokenType: BuilderArtifactType | undefined;
  let hasOnlyFailed = true;
  const found = () => ({ type: brokenType ?? (/next\.?js/i.test(asks.join("\n")) ? "nextjs-bundle" : "page"), asks }) as const;
  for (const [at, { role, content }] of [...messages.entries()].toReversed()) {
    if (role === "assistant") {
      if (builderNotice(content)) continue;
      const creation = readSharedCreation(content);
      if (creation && !isUnreadableCreation(content)) return { type: brokenType ?? creation.type, asks: [], isChange: true };
      // "document" is also what a creation too broken to say its type gives.
      if (creation && creation.type !== "document") brokenType ??= creation.type;
      if (creation) continue;
      if (asks.length > 0) return found();
      hasOnlyFailed = false;
    } else if (role === "user" && !isRefineRequest(content)) {
      const isRequest = detectBuildIntent(content) || (hasOnlyFailed && asksForOne(content));
      if (isRequest || (hasOnlyFailed && !isAboutLastBuild(content))) asks.unshift(content);
      // "Make a bigger title" is a request only when there was nothing to change.
      const changed = isRequest && asksForChange(content) ? creationToChange(messages.slice(0, at)) : undefined;
      if (changed) return { type: brokenType ?? changed, asks, isChange: true };
      if (isRequest) return found();
    }
  }
  return found();
}

/** The type of the last creation, when nothing but failed changes to it came after. */
function creationToChange(messages: Messages): BuilderArtifactType | undefined {
  for (const { role, content } of messages.toReversed()) {
    if (role === "assistant" && !builderNotice(content)) {
      const creation = readSharedCreation(content);
      if (!creation) return undefined;
      if (!isUnreadableCreation(content)) return creation.type;
    } else if (role === "user" && !isRefineRequest(content) && !asksForChange(content) && (detectBuildIntent(content) || asksForOne(content))) {
      return undefined;
    }
  }
  return undefined;
}
