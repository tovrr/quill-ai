/**
 * Body of a chat request sent by the /agent page. Kept out of the page so the
 * web search rule can be tested: search is on when the button is on, or when this
 * one message carries a one-time `webSearch: true` (a "Search" from the card).
 * Automatic sends after tool approvals and regenerated answers carry no such flag.
 */
export type AgentChatRequestState = {
  mode: unknown;
  builderTarget: unknown;
  builderLocks: unknown;
  builderSession: unknown;
  userCustomization: unknown;
  webSearchButtonOn: boolean;
  killerId: string | null;
};

export function buildAgentChatRequestBody(
  request: { body?: object; id: string; messages: unknown[] },
  state: AgentChatRequestState,
): Record<string, unknown> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  return {
    ...body,
    messages: request.messages,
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
