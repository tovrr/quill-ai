import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ streamText: vi.fn(), recordModelUsage: vi.fn() }));

vi.mock("ai", async (importOriginal) => ({ ...(await importOriginal<typeof import("ai")>()), streamText: mocks.streamText }));
vi.mock("@/lib/data/db-helpers", () => ({ saveMessage: vi.fn(), createArtifactVersion: vi.fn() }));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));
vi.mock("@/lib/chat/budget-reservations", () => ({ EXPECTED_OUTPUT_TOKENS: { thinking: 1 }, releaseBudget: vi.fn() }));
vi.mock("@/lib/builder/metrics", () => ({ recordBuilderMetric: vi.fn() }));

import {
  allowsAutoRepair,
  AUTO_REPAIR_MAX_USD,
  AUTO_REPAIRS_MAX,
  AUTO_RUN_MAX_USD,
  FAILED_START_SECONDS,
  PREVIEW_LIFETIME_SECONDS,
  PREVIEW_USD_PER_SECOND,
  repairsInARow,
} from "@/lib/builder/auto-run";
import { affordableOutputTokens, buildTwoPassBuilderStream } from "@/lib/chat/two-pass-builder";
import { estimateTextCostUsd } from "@/lib/observability/model-prices";

const user = (content: string) => ({ role: "user", content });
const fix = user("Fix this preview error:\nModule not found");
const fixFr = user("Corrige cette erreur de l’aperçu\u00a0:\nModule not found");
const project = { role: "assistant", content: "<quill-artifact>{}</quill-artifact>" };

describe("the repairs of one creation", () => {
  it("counts the repairs since the last other message", () => {
    expect(repairsInARow([])).toBe(0);
    expect(repairsInARow([user("a shop"), project])).toBe(0);
    expect(repairsInARow([user("a shop"), project, fix, project, fixFr])).toBe(2);
    expect(repairsInARow([user("a shop"), project, fix, project, user("add a cart"), project])).toBe(0);
  });

  it("answers two of them, for a paid account only", () => {
    const first = [user("a shop"), project, fix];
    const second = [...first, project, fix];
    expect(allowsAutoRepair({ messages: first, hasPaidAccess: true })).toBe(true);
    expect(allowsAutoRepair({ messages: second, hasPaidAccess: true })).toBe(true);
    expect(allowsAutoRepair({ messages: [...second, project, fix], hasPaidAccess: true })).toBe(false);
    expect(allowsAutoRepair({ messages: first, hasPaidAccess: false })).toBe(false);
    expect(allowsAutoRepair({ messages: [user("a shop")], hasPaidAccess: true })).toBe(false);
  });

  it("stays within the cost of one creation", () => {
    const previews = PREVIEW_USD_PER_SECOND * (PREVIEW_LIFETIME_SECONDS + AUTO_REPAIRS_MAX * FAILED_START_SECONDS);
    expect(previews + AUTO_REPAIRS_MAX * AUTO_REPAIR_MAX_USD).toBeCloseTo(AUTO_RUN_MAX_USD);
    expect(AUTO_REPAIR_MAX_USD).toBeGreaterThan(0.04);
  });
});

const MODEL = { provider: "google", model: "gemini-3.5-flash-lite" } as const;

describe("the cost limit of a build", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  /** Every pass spends all it may, or `outputTokens`. */
  async function build(maxCostUsd: number | undefined, outputTokens?: number) {
    mocks.streamText.mockImplementation((call: { maxOutputTokens?: number }) => ({
      textStream: (async function* () {
        yield `A page that cannot be read ${mocks.streamText.mock.calls.length}`;
      })(),
      usage: Promise.resolve({ inputTokens: 1000, outputTokens: outputTokens ?? call.maxOutputTokens }),
      finishReason: Promise.resolve("stop"),
      providerMetadata: Promise.resolve(undefined),
    }));
    const stream = buildTwoPassBuilderStream({
      userInput: "Fix it",
      requestedBuilderTarget: "nextjs-bundle",
      model: {} as never,
      modelId: MODEL.model,
      provider: MODEL.provider,
      modelMessages: [{ role: "user", content: "x".repeat(3000) }],
      systemPrompt: "system",
      qualityRetryThreshold: 70,
      shouldPersist: false,
      selectedMode: "thinking",
      maxCostUsd,
    });
    const reader = stream.getReader();
    while (!(await reader.read()).done);
    return estimateTextCostUsd({ ...MODEL, ...mocks.recordModelUsage.mock.calls[0][0].usage });
  }

  it("never spends more than the limit", async () => {
    expect(await build(AUTO_REPAIR_MAX_USD)).toBeLessThanOrEqual(AUTO_REPAIR_MAX_USD);
    expect(mocks.streamText).toHaveBeenCalledTimes(1);
  });

  it("keeps the other passes while they fit", async () => {
    expect(await build(AUTO_REPAIR_MAX_USD, 2000)).toBeLessThanOrEqual(AUTO_REPAIR_MAX_USD);
    expect(mocks.streamText.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("changes nothing for a build without a limit", async () => {
    await build(undefined, 60_000);
    expect(mocks.streamText.mock.calls.length).toBeGreaterThanOrEqual(3);
    for (const [call] of mocks.streamText.mock.calls) expect(call.maxOutputTokens).toBeUndefined();
  });

  it("leaves room for the prompt in the length of the answer", () => {
    const tokens = (promptLength: number) => affordableOutputTokens({ ...MODEL, promptLength, budgetUsd: 0.04 })!;
    expect(tokens(0)).toBe(16_000);
    expect(tokens(60_000)).toBe(13_600);
    expect(tokens(3_000_000)).toBe(1);
    expect(affordableOutputTokens({ provider: "apex", model: "apex:fast", promptLength: 10, budgetUsd: 0.04 })).toBeUndefined();
  });
});
