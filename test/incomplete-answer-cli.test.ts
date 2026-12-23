import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => {
  process.env.QUILL_CLI_KEY = "test-cli-key";
  return { model: null as unknown, provider: "google", recordModelUsage: vi.fn(), releaseBudget: vi.fn() };
});

vi.mock("@/lib/chat/model-selection", () => ({
  resolveModelForMode: async () => ({ model: mocks.model, provider: mocks.provider, modelId: "fake-model" }),
}));
vi.mock("@/lib/chat/cost-budgets", () => ({
  CLI_ROUTE: "/api/cli/chat",
}));
vi.mock("@/lib/chat/budget-reservations", () => ({
  reserveCliDollarBudget: async () => ({ allowed: true, reservation: { key: "budget:cli:1" } }),
  estimateCallCostUsd: () => 0,
  releaseBudget: mocks.releaseBudget,
}));
vi.mock("@/lib/observability/metrics", () => ({ recordModelUsage: mocks.recordModelUsage }));

import { POST } from "@/app/api/cli/chat/route";
import { CLI_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { CUTS, PROVIDERS, providerModel } from "./helpers/provider-endings";

beforeEach(() => {
  vi.clearAllMocks();
  for (const method of ["warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

describe.each(PROVIDERS)("/api/cli/chat with %s", (provider) => {
  type Ending = Parameters<typeof providerModel>[1][number]["ending"];
  function ask(ending: Ending) {
    mocks.model = providerModel(provider, [{ text: "Some text", ending }]).model;
    mocks.provider = provider;
    return POST(
      new NextRequest("http://localhost/api/cli/chat", {
        method: "POST",
        headers: { authorization: "Bearer test-cli-key" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
      }),
    );
  }
  async function events(ending: Ending) {
    const res = await ask(ending);
    return (await res.text())
      .split("\n\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line.slice(6)));
  }

  it("ends a complete answer with done", async () => {
    const all = await events("complete");
    expect(all.map((event) => event.type)).toEqual(["text", "done"]);
  });

  it.each(CUTS)("ending %s: ends with error, never done, and still records the usage", async (ending, reason) => {
    const all = await events(ending);
    expect(all.map((event) => event.type)).toEqual(["text", "error"]);
    expect(all[1]).toEqual({ type: "error", message: CLI_INCOMPLETE_TEXT[reason], incomplete: reason });
    expect(mocks.recordModelUsage).toHaveBeenCalledTimes(1);
  });

  it("releases the reservation when the answer fails before its usage is recorded", async () => {
    await events("complete");
    expect(mocks.releaseBudget).not.toHaveBeenCalled();
    mocks.recordModelUsage.mockRejectedValueOnce(new Error("failed"));
    expect((await events("complete")).at(-1)).toMatchObject({ type: "error" });
    expect(mocks.releaseBudget).toHaveBeenCalledWith({ key: "budget:cli:1" });
  });

  it("still records the usage when the terminal stops the answer", async () => {
    const res = await ask("complete");
    void res.body!.cancel();
    await vi.waitFor(() =>
      expect(mocks.recordModelUsage).toHaveBeenCalledWith(
        expect.objectContaining({ usage: expect.objectContaining({ inputTokens: 10, outputTokens: 5 }) }),
      ),
    );
  });
});

describe("the quill command", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  async function quill(events: object[]) {
    server = createServer((_, res) => res.end(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")));
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, ["cli/index.mjs", "--url", url, "--key", "k", "hi"], (error, stdout, stderr) =>
        resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr }),
      );
    });
  }

  it("exits 0 for a complete answer", async () => {
    expect(await quill([{ type: "text", delta: "Hello" }, { type: "done" }])).toEqual({ code: 0, stdout: "Hello\n", stderr: "" });
  });

  it("prints the partial answer, says why on stderr and exits 1", async () => {
    const message = CLI_INCOMPLETE_TEXT.length;
    const out = await quill([{ type: "text", delta: "Hel" }, { type: "error", message, incomplete: "length" }]);
    expect(out).toEqual({ code: 1, stdout: "Hel\n", stderr: `Error: ${message}\n` });
  });

  it("does not take a connection that closes early for a complete answer", async () => {
    const out = await quill([{ type: "text", delta: "Hel" }]);
    expect(out.code).toBe(1);
    expect(out.stderr).toContain("the connection closed before the end");
  });
});
