import { isUnreadableCreation, type BuilderArtifactType } from "@/lib/builder/artifacts";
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
  const request = messages.slice(0, at).findLast((message) => message.role === "user")?.content ?? "";
  return /next\.?js/i.test(request) ? "nextjs-bundle" : "page";
}
