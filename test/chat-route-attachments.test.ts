import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The real AI SDK and Google provider, with only the network replaced: what is checked is what Google gets. */
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => ({ user: { id: "u1", email: "u1@example.test" } }) } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
const unsaved = vi.hoisted(() => ({ reason: null as "account" | "all" | null }));
const saveMessage = vi.hoisted(() => vi.fn(async (message: unknown) => (void message, { id: "m1", unsavedFiles: unsaved.reason })));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: vi.fn(),
  saveMessage,
  updateChatTitle: vi.fn(),
  getChatById: async () => null,
  getChatFiles: async () => [],
  countUserMessagesToday: async () => 0,
  getUserEntitlementByUserId: async () => null,
  spendToolApprovals: vi.fn(),
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: true }) }));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: vi.fn() }));
vi.mock("@/lib/observability/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true, limit: 20, remaining: 19, retryAfterSeconds: 0 }),
}));
vi.mock("@/lib/chat/access-gates", () => ({ evaluateChatAccess: async () => ({ hasPaidAccess: true, userTier: "pro" }) }));
vi.mock("@/lib/chat/token-budgets", () => ({ checkTokenBudget: async () => ({ allowed: true }), getContextTokenBudget: () => 50_000 }));
vi.mock("@/lib/chat/budget-reservations", () => ({
  BUILDER_CALLS: 3,
  EXPECTED_OUTPUT_TOKENS: { fast: 1 },
  estimateCallCostUsd: () => 0,
  releaseBudget: vi.fn(),
  reserveDollarBudget: async () => ({ allowed: true, reservation: null }),
  hasTrialBudgetFor: async () => true,
}));
vi.mock("@/lib/models/openrouter", () => ({ getBestFreeModel: async () => "free-model" }));

const PDF = Buffer.from("%PDF-1.4\n%%EOF").toString("base64");
const request = (mode: string, filename = "MPS API_ENG.pdf", mediaType = "application/pdf", later: object[] = [], question = "Summarise the attached document in five points.") =>
  new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId: "c1",
      mode,
      messages: [
        {
          id: "u1",
          role: "user",
          parts: [
            { type: "file", filename, mediaType, url: `data:${mediaType};base64,${PDF}` },
            { type: "text", text: question },
          ],
        },
        ...later,
      ],
    }),
  });

const network = vi.fn(async (url: unknown, init?: RequestInit) => {
  void url;
  void init;
  const answer = { candidates: [{ content: { role: "model", parts: [{ text: "Five points" }] }, finishReason: "STOP" }] };
  return new Response(`data: ${JSON.stringify(answer)}\n\n`, { headers: { "Content-Type": "text/event-stream" } });
});

const post = async (req: Request) => {
  vi.resetModules();
  const { POST } = await import("@/app/api/chat/route");
  const res = await POST(req);
  return { status: res.status, text: await res.text() };
};

beforeEach(() => {
  vi.clearAllMocks();
  unsaved.reason = null;
  vi.stubGlobal("fetch", network);
  for (const name of ["APEX_CHAT_ENABLED", "HERMES_CHAT_ENABLED", "AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY"]) vi.stubEnv(name, "");
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key");
  for (const level of ["info", "log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("chat route: attached PDF", () => {
  it.each(["auto", "fast", "thinking", "advanced"])("reaches Google in %s mode", async (mode) => {
    const res = await post(request(mode));
    expect(res.status).toBe(200);
    expect(res.text).toContain("Five points");
    expect(network).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(String(network.mock.calls[0][1]?.body));
    expect(sent.contents[0].parts).toEqual([
      { inlineData: { mimeType: "application/pdf", data: PDF } },
      { text: "Summarise the attached document in five points." },
    ]);
    // The conversation keeps the file as the user sent it.
    expect(saveMessage.mock.calls[0][0]).toMatchObject({ role: "user", parts: [{ type: "file" }, { type: "text" }] });
  });

  it("is answered with a note when it could not be saved", async () => {
    unsaved.reason = "account";
    const note = "you have reached your limit of 100 MB of saved files";
    const res = await post(request("thinking"));
    expect(res.text).toContain("Five points");
    expect(res.text).toContain(note);
    expect(res.text.indexOf(note)).toBeLessThan(res.text.indexOf('"type":"finish"'));
    expect(saveMessage.mock.calls[0][0]).toMatchObject({ fileOwner: { userId: "u1", maxBytes: 100_000_000 } });
    await vi.waitFor(() =>
      expect(saveMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ role: "assistant", content: "Five points", note: expect.stringContaining(note) }),
      ),
    );
  });

  it("goes to Google even when Fast runs on OpenRouter", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubEnv("OPENROUTER_FAST_ENABLED", "true");
    expect((await post(request("fast"))).status).toBe(200);
    expect(String(network.mock.calls[0][0])).toContain("googleapis.com");
  });

  it.each<[string, Record<string, string>]>([
    ["Apex", { APEX_CHAT_ENABLED: "true", APEX_BASE_URL: "https://apex.test", APEX_API_KEY: "k" }],
    ["Hermes", { HERMES_CHAT_ENABLED: "true", HERMES_BASE_URL: "https://hermes.test", HERMES_API_KEY: "k" }],
    ["OpenRouter alone", { GOOGLE_GENERATIVE_AI_API_KEY: "", OPENROUTER_API_KEY: "k" }],
  ])("is refused with a clear text on %s", async (_name, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const res = await post(request("fast"));
    expect(res.status).toBe(400);
    expect(res.text).toContain("cannot read PDFs or images");
    expect(network).not.toHaveBeenCalled();
  });

  const failWith = (status: number, code: string, message: string) =>
    network.mockImplementationOnce(async () => Response.json({ error: { code: status, status: code, message } }, { status }));
  const REFUSED = "Nirlo could not open MPS API_ENG.pdf.";

  it.each(["Summarise the attached document in five points.", "Build a landing page from this document"])(
    "does not say that a refused file was read: %s",
    async (question) => {
      unsaved.reason = "all";
      failWith(400, "INVALID_ARGUMENT", "The document has no pages.");
      const res = await post(request("thinking", undefined, undefined, [], question));
      expect(res.text).toContain(REFUSED);
      expect(res.text).not.toContain("Your files were read");
      await vi.waitFor(() => expect(saveMessage).toHaveBeenCalledTimes(2));
      expect((saveMessage.mock.calls[1][0] as { note?: string | null }).note ?? null).toBeNull();
    },
  );

  it.each(["Summarise the attached document in five points.", "Build a landing page from this document"])(
    "says and saves that Google refused the file: %s",
    async (question) => {
      failWith(400, "INVALID_ARGUMENT", "The document has no pages.");
      const res = await post(request("thinking", undefined, undefined, [], question));
      expect(res.text).toContain(REFUSED);
      await vi.waitFor(() =>
        expect(saveMessage).toHaveBeenLastCalledWith(
          expect.objectContaining({ role: "assistant", content: expect.stringContaining(REFUSED) }),
        ),
      );
      expect(network).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    [403, "PERMISSION_DENIED", "No access"],
    [400, "INVALID_ARGUMENT", "API key not valid"],
  ])("does not blame the file for another failure: %s %s %s", async (status, code, message) => {
    failWith(status, code, message);
    const res = await post(request("thinking"));
    expect(res.text).toContain("a technical problem interrupted it");
    expect(res.text).not.toContain(REFUSED);
    expect(saveMessage).toHaveBeenCalledTimes(1);
  });

  it("does not blame a file that the model already answered about", async () => {
    failWith(400, "INVALID_ARGUMENT", "The document has no pages.");
    const res = await post(
      request("thinking", undefined, undefined, [
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "Five points" }] },
        { id: "u2", role: "user", parts: [{ type: "text", text: "And the second page?" }] },
      ]),
    );
    expect(res.text).toContain("a technical problem interrupted it");
    expect(res.text).not.toContain(REFUSED);
  });

  it("does not refuse a later question without a file on a model that reads text only", async () => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "k");
    const res = await post(
      request("fast", "doc.pdf", "application/pdf", [
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "Five points" }] },
        { id: "u2", role: "user", parts: [{ type: "text", text: "Thanks. What is a VAT number?" }] },
      ]),
    );
    expect(res.status).toBe(200);
    const sent = String(network.mock.calls[0][1]?.body);
    expect(sent).toContain("The content of doc.pdf is not available to you");
    expect(sent).not.toContain(PDF);
  });

  it("refuses a file it cannot read before any model call", async () => {
    const res = await post(request("auto", "old.doc", "application/msword"));
    expect(res.status).toBe(400);
    expect(res.text).toContain("Nirlo cannot read old.doc");
    expect(network).not.toHaveBeenCalled();
    expect(saveMessage).not.toHaveBeenCalled();
  });
});
