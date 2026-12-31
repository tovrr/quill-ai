import { describe, expect, it, vi } from "vitest";
import { AbstractChat, DefaultChatTransport, type ChatState, type UIMessage } from "ai";
import { buildAgentChatRequestBody, type AgentChatRequestState } from "@/lib/chat/agent-chat-request";

const state = (overrides: Partial<AgentChatRequestState> = {}): AgentChatRequestState => ({
  mode: "auto",
  builderTarget: "auto",
  builderLocks: {},
  builderSession: {},
  userCustomization: {},
  webSearchButtonOn: false,
  killerId: null,
  ...overrides,
});

describe("buildAgentChatRequestBody", () => {
  it("searches when this one message carries the card's flag", () => {
    const body = buildAgentChatRequestBody({ body: { webSearch: true }, id: "c1", messages: [] }, state());
    expect(body.webSearch).toBe(true);
  });

  it("does not search for a message without the flag (automatic sends, regenerate)", () => {
    expect(buildAgentChatRequestBody({ id: "c1", messages: [] }, state()).webSearch).toBe(false);
    expect(buildAgentChatRequestBody({ body: {}, id: "c1", messages: [] }, state()).webSearch).toBe(false);
    expect(buildAgentChatRequestBody({ body: { webSearch: "yes" }, id: "c1", messages: [] }, state()).webSearch).toBe(
      false,
    );
  });

  it("tells the server that no one asked for a repair", () => {
    expect(buildAgentChatRequestBody({ body: { autoRepair: true }, id: "c1", messages: [] }, state()).autoRepair).toBe(true);
    expect(buildAgentChatRequestBody({ id: "c1", messages: [] }, state()).autoRepair).toBeUndefined();
  });

  it("searches when the button is on", () => {
    expect(buildAgentChatRequestBody({ id: "c1", messages: [] }, state({ webSearchButtonOn: true })).webSearch).toBe(
      true,
    );
  });

  it("leaves an image that was not saved out of the request, and keeps links to saved ones", () => {
    const message = (text: string) => ({ id: "a", role: "assistant", parts: [{ type: "text", text }] });
    const messages = [message(`![a cat](data:image/png;base64,${"A".repeat(5_000_000)})`), message("![a](/api/files/img-1)")];
    const body = buildAgentChatRequestBody({ id: "c1", messages }, state());
    expect(body.messages).toEqual([message("[Image not saved: a cat]"), message("![a](/api/files/img-1)")]);
  });

  it("keeps the page state and the killer id", () => {
    const body = buildAgentChatRequestBody({ id: "c1", messages: ["m"] }, state({ mode: "fast", killerId: "k1" }));
    expect(body).toMatchObject({ chatId: "c1", messages: ["m"], mode: "fast", killerId: "k1", webSearch: false });
    expect("killerId" in buildAgentChatRequestBody({ id: "c1", messages: [] }, state())).toBe(false);
  });
});

class TestState implements ChatState<UIMessage> {
  status: ChatState<UIMessage>["status"] = "ready";
  error: Error | undefined = undefined;
  messages: UIMessage[] = [];
  pushMessage = (message: UIMessage) => {
    this.messages = [...this.messages, message];
  };
  popMessage = () => {
    this.messages = this.messages.slice(0, -1);
  };
  replaceMessage = (index: number, message: UIMessage) => {
    this.messages = this.messages.map((m, i) => (i === index ? message : m));
  };
  snapshot = <T>(value: T): T => value;
}

class TestChat extends AbstractChat<UIMessage> {
  constructor(transport: DefaultChatTransport<UIMessage>) {
    super({ id: "c1", transport, state: new TestState() });
  }
}

describe("the one-time flag through the AI SDK", () => {
  it("is sent with the accepted message only, not with the next one", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"type":"start"}\n\ndata: {"type":"finish"}\n\n'));
          controller.close();
        },
      });
      return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
    });
    const transport = new DefaultChatTransport<UIMessage>({
      api: "/api/chat",
      fetch: fetchMock as unknown as typeof fetch,
      prepareSendMessagesRequest: ({ body, id, messages }) => ({
        body: buildAgentChatRequestBody({ body, id, messages }, state()),
      }),
    });
    const chat = new TestChat(transport);

    await chat.sendMessage({ text: "Top 5 AI code assistants in 2026" }, { body: { webSearch: true } });
    await chat.sendMessage({ text: "And in 2025?" });

    expect(bodies.map((b) => b.webSearch)).toEqual([true, false]);
  });
});
