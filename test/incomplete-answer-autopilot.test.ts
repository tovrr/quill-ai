import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsonSchema, tool } from "ai";

const mocks = vi.hoisted(() => ({
  model: null as unknown,
  provider: "google",
  checkTokenBudget: vi.fn(),
  reserveDollarBudget: vi.fn(),
  releaseBudget: vi.fn(),
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  recordModelUsage: vi.fn(),
}));

vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: mocks.model, provider: mocks.provider, modelId: "fake-model" }),
}));
vi.mock("@/lib/chat/token-budgets", () => ({ checkTokenBudget: mocks.checkTokenBudget }));
vi.mock("@/lib/chat/budget-reservations", () => ({
  reserveDollarBudget: mocks.reserveDollarBudget,
  releaseBudget: mocks.releaseBudget,
  estimateCallCostUsd: () => 0.001,
}));
vi.mock("@/lib/auth/entitlements", () => ({ resolveUserEntitlements: async () => ({ canUsePaidModes: false }) }));
vi.mock("@/lib/data/db-helpers", () => ({ createChat: mocks.createChat, saveMessage: mocks.saveMessage }));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/execution/service", () => ({ executeCode: vi.fn() }));
vi.mock("@/lib/rag/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: vi.fn() }));

import { AUTOPILOT_MAX_ATTEMPTS, runWorkflow } from "@/lib/autopilot/run-workflow";
import { autopilotIncompleteText } from "@/lib/agent/incomplete-answer";
import { computeToolPolicyHash } from "@/lib/autopilot/tool-policy";
import type { ToolSpec } from "@/lib/tools/registry";
import { MockLanguageModelV4 } from "ai/test";
import { PROVIDERS, providerModel, type ProviderName, type Reply } from "./helpers/provider-endings";

const workflow = { id: "wf-1", userId: "owner-1", name: "Digest", prompt: "Summarize", cronExpression: "0 9 * * *", timezone: "UTC" };

function script(provider: ProviderName, replies: Reply[]) {
  const scripted = providerModel(provider, replies);
  mocks.model = scripted.model;
  mocks.provider = provider;
  return scripted.calls;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.checkTokenBudget.mockResolvedValue({ allowed: true });
  mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation: null });
  mocks.createChat.mockResolvedValue({ id: "chat-1" });
});

describe.each(PROVIDERS)("an Autopilot run with %s", (provider) => {
  it("succeeds on a complete answer, in one call", async () => {
    const calls = script(provider, [{ text: "The digest.", ending: "complete" }]);
    expect(await runWorkflow(workflow)).toMatchObject({ status: "success", summary: "The digest." });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["length", "incomplete_length"],
    ["content-filter", "incomplete_filter"],
  ] as const)("ending %s: fails at once, no second call, and the chat says it is incomplete", async (ending, reasonCode) => {
    const calls = script(provider, [{ text: "Half a dig", ending }]);
    const result = await runWorkflow(workflow);
    const notice = autopilotIncompleteText(ending, true);
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ status: "failed", reasonCode, summary: `${notice}\n\nHalf a dig`, chatId: "chat-1" });
    expect(mocks.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ content: `Half a dig\n\n${notice}` }));
  });

  it("a technical problem gets one more attempt, never more", async () => {
    const calls = script(provider, [{ text: "Half", ending: "error" }]);
    const result = await runWorkflow(workflow);
    expect(AUTOPILOT_MAX_ATTEMPTS).toBe(2);
    expect(calls).toHaveLength(2);
    expect(result).toMatchObject({ status: "failed", reasonCode: "incomplete_error" });
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(2);
    expect(mocks.saveMessage).toHaveBeenCalledTimes(1);
  });

  it("keeps only the second answer when it is complete", async () => {
    script(provider, [
      { text: "Half", ending: "error" },
      { text: "The digest.", ending: "complete" },
    ]);
    expect(await runWorkflow(workflow)).toMatchObject({ status: "success", summary: "The digest." });
    expect(mocks.saveMessage).toHaveBeenCalledWith(expect.objectContaining({ content: "The digest." }));
  });

  it("records the first attempt, then lets the monthly budget refuse the second", async () => {
    const calls = script(provider, [{ text: "Half", ending: "error" }]);
    mocks.reserveDollarBudget
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ allowed: false, reason: "Monthly usage limit reached." });
    const result = await runWorkflow(workflow);
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ status: "failed", summary: "Usage limit reached: Monthly usage limit reached." });
    expect(mocks.recordModelUsage.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.reserveDollarBudget.mock.invocationCallOrder[1],
    );
  });
});

describe("an Autopilot run, whatever the provider", () => {
  it("reserves each attempt on its own, and settles each with its usage", async () => {
    script("google", [{ text: "Half", ending: "error" }, { text: "The digest.", ending: "complete" }]);
    mocks.reserveDollarBudget
      .mockResolvedValueOnce({ allowed: true, reservation: { key: "first" } })
      .mockResolvedValueOnce({ allowed: true, reservation: { key: "second" } });
    expect(await runWorkflow(workflow)).toMatchObject({ status: "success" });
    expect(mocks.recordModelUsage.mock.calls.map(([input]) => input.reservation)).toEqual([{ key: "first" }, { key: "second" }]);
  });

  it("releases the reservation when the model call fails", async () => {
    mocks.model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("provider down");
      },
    });
    mocks.reserveDollarBudget.mockResolvedValue({ allowed: true, reservation: { key: "held" } });
    expect(await runWorkflow(workflow)).toMatchObject({ status: "failed" });
    expect(mocks.releaseBudget).toHaveBeenCalledWith({ key: "held" });
    expect(mocks.recordModelUsage).not.toHaveBeenCalled();
  });

  it("a dry run saves no chat and does not point to one", async () => {
    script("google", [{ text: "Half", ending: "length" }]);
    const result = await runWorkflow({ ...workflow, mode: "observe" });
    expect(result.summary).toBe(`${autopilotIncompleteText("length", false)}\n\nHalf`);
    expect(mocks.createChat).not.toHaveBeenCalled();
  });

  it("is not repeated after a technical problem once a tool has run", async () => {
    const inputSchema = jsonSchema<{ q: string }>({ type: "object", properties: { q: { type: "string" } } });
    const execute = vi.fn(async () => ({ ok: true }));
    const spec: ToolSpec = {
      name: "fake_write",
      description: "Writes one thing.",
      inputSchema,
      risk: "write",
      requires: { auth: true, paid: false, codeExecution: false },
      approval: "none",
      build: () => tool({ description: "Writes one thing.", inputSchema, execute }),
    };
    const policy = { registry: [spec], allowlist: ["fake_write"] };
    const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
    let n = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        n += 1;
        return (n === 1
          ? {
              content: [{ type: "tool-call", toolCallId: "c1", toolName: "fake_write", input: '{"q":"x"}' }],
              finishReason: { unified: "tool-calls", raw: undefined },
              usage,
              warnings: [],
            }
          : { content: [], finishReason: { unified: "error", raw: undefined }, usage, warnings: [] }) as never;
      },
    });
    mocks.model = model;
    const result = await runWorkflow({ ...workflow, policyHash: await computeToolPolicyHash([spec]) }, policy);
    expect(result).toMatchObject({ status: "failed", reasonCode: "incomplete_error" });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(n).toBe(2);
  });
});
