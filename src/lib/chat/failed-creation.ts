import { isUnreadableCreation, type BuilderArtifactType } from "@/lib/builder/artifacts";
import { detectBuildIntent, isRefineRequest } from "@/lib/chat/build-intent";
import { readSharedCreation } from "@/lib/chat/shared-creation";
import { BUILDER_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";

/** The builder answered, and what it wrote cannot be shown: the raw code would fill the chat. */
export const BUILD_FAILED_TEXT = BUILDER_INCOMPLETE_TEXT.error;

const BUILDER_NOTICES: ReadonlySet<string> = new Set(Object.values(BUILDER_INCOMPLETE_TEXT));

/**
 * The kind of creation the last answer should have been, when it failed. The Canvas then holds
 * nothing, but "the page is blank" and "build it again" still ask for a new build.
 */
export function failedCreationType(messages: ReadonlyArray<{ role: string; content: string }>): BuilderArtifactType | undefined {
  const at = messages.findLastIndex((message) => message.role === "assistant");
  if (at < 0) return undefined;
  const answer = messages[at].content;
  if (isUnreadableCreation(answer)) return readSharedCreation(answer)?.type;
  if (!BUILDER_NOTICES.has(answer.trim())) return undefined;
  return requestedType(messages.slice(0, at));
}

/** "Build it again" and "it is blank" do not say what to build: look further back, up to the request or the creation. */
function requestedType(messages: ReadonlyArray<{ role: string; content: string }>): BuilderArtifactType {
  for (const { role, content } of messages.toReversed()) {
    if (role === "assistant") {
      const creation = readSharedCreation(content);
      // "document" is also what a creation too broken to say its type gives.
      if (creation && !(creation.type === "document" && isUnreadableCreation(content))) return creation.type;
    } else if (role === "user" && !isRefineRequest(content)) {
      if (/next\.?js/i.test(content)) return "nextjs-bundle";
      if (detectBuildIntent(content)) return "page";
    }
  }
  return "page";
}
