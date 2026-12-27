import { isUnreadableCreation, type BuilderArtifactType } from "@/lib/builder/artifacts";
import { detectBuildIntent, isRefineRequest } from "@/lib/chat/build-intent";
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

const MAX_QUOTED_REQUEST = 2_000;

/**
 * For the builder, when the last message is only about a build that failed. Without it, "the page is
 * blank" gives a blank page. A message that asks for something new speaks for itself.
 */
export function failedBuildPrompt(messages: Messages): string | null {
  const before = beforeFailure(messages);
  const last = messages.at(-1);
  if (!before || last?.role !== "user" || detectBuildIntent(last.content)) return null;
  const { request } = requestBefore(before);
  if (!request) return null;
  return [
    "The previous build failed and the user saw nothing of it. Their last message is about that failure: it does not describe what to build.",
    `Build this request of theirs in full, with any change the last message asks for: ${JSON.stringify(request.slice(0, MAX_QUOTED_REQUEST))}`,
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

/** "Build it again" and "it is blank" do not say what to build: look further back, up to the request or the creation. */
function requestBefore(messages: Messages): { type: BuilderArtifactType; request?: string } {
  let type: BuilderArtifactType | undefined;
  for (const { role, content } of messages.toReversed()) {
    if (role === "assistant") {
      const creation = readSharedCreation(content);
      if (!creation) continue;
      if (!isUnreadableCreation(content)) return { type: type ?? creation.type };
      // "document" is also what a creation too broken to say its type gives.
      if (creation.type !== "document") type ??= creation.type;
    } else if (role === "user" && !isRefineRequest(content)) {
      const isNext = /next\.?js/i.test(content);
      if (isNext || detectBuildIntent(content)) return { type: type ?? (isNext ? "nextjs-bundle" : "page"), request: content };
    }
  }
  return { type: type ?? "page" };
}
