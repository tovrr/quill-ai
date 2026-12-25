import { withoutInlineImages } from "@/lib/chat/generated-images";
import { withRecentFilesOnly } from "@/lib/chat/attachment-types";
import type { Mode } from "@/components/agent/TaskInput";
import type { BuilderLocks, BuilderSessionContext, BuilderTarget } from "@/lib/builder/artifacts";
import type { UserInstructionProfile } from "@/lib/extensions/customization";

/**
 * Body of a chat request sent by the /agent page. Kept out of the page so the
 * web search rule can be tested: search is on when the button is on, or when this
 * one message carries a one-time `webSearch: true` (a "Search" from the card).
 * Automatic sends after tool approvals and regenerated answers carry no such flag.
 */
export type AgentChatRequestState = {
  mode: Mode;
  builderTarget: BuilderTarget;
  builderLocks: BuilderLocks;
  builderSession: BuilderSessionContext;
  userCustomization: UserInstructionProfile;
  webSearchButtonOn: boolean;
  killerId: string | null;
};

function withoutUnsavedImages(message: unknown): unknown {
  const parts = (message as { parts?: unknown } | null)?.parts;
  if (!Array.isArray(parts)) return message;
  return {
    ...(message as object),
    parts: parts.map((part: { type?: unknown; text?: unknown } | null) =>
      part?.type === "text" && typeof part.text === "string" ? { ...part, text: withoutInlineImages(part.text) } : part,
    ),
  };
}

export function buildAgentChatRequestBody(
  request: { body?: object; id: string; messages: unknown[] },
  state: AgentChatRequestState,
): Record<string, unknown> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  return {
    ...body,
    messages: withRecentFilesOnly(request.messages.map(withoutUnsavedImages)),
    chatId: request.id,
    mode: state.mode,
    builderTarget: state.builderTarget,
    builderLocks: state.builderLocks,
    builderSession: state.builderSession,
    userCustomization: state.userCustomization,
    webSearch: state.webSearchButtonOn || body.webSearch === true,
    ...(state.killerId ? { killerId: state.killerId } : {}),
  };
}
