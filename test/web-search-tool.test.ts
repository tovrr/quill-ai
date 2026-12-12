import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/execution/service", () => ({ executeCode: vi.fn() }));
vi.mock("@/lib/rag/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/rag/search", () => ({ searchChunks: vi.fn() }));

import { buildToolsForRequest, GUEST_USER_ID, TOOL_REGISTRY } from "@/lib/tools/registry";
import { autopilotToolSpecs } from "@/lib/autopilot/tool-policy";
import { buildWebSearchTool, prefetchWebSearchContext, WEB_SEARCH_TOOL_GUIDANCE } from "@/lib/tools/web-search";
import type { WebSearchItem } from "@/lib/integrations/web-search";

type Executable = { execute: (input: unknown, options: unknown) => Promise<unknown> };
const call = (tool: unknown, input: unknown) => (tool as Executable).execute(input, { toolCallId: "t", messages: [] });

const RESULT: WebSearchItem = { title: "Doc", url: "https://example.com", snippet: "s" };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("web_search in the registry", () => {
  it("is given only to a signed-in request whose web search passed the gates", () => {
    const names = (ctx: Parameters<typeof buildToolsForRequest>[0]) => Object.keys(buildToolsForRequest(ctx));
    expect(names({ userId: "u1", canRunCode: false, tier: "free", webSearch: true })).toContain("web_search");
    expect(names({ userId: "u1", canRunCode: false, tier: "free", webSearch: false })).not.toContain("web_search");
    expect(names({ userId: "u1", canRunCode: false, tier: "pro" })).not.toContain("web_search");
    expect(names({ userId: GUEST_USER_ID, canRunCode: false, tier: "free", webSearch: true })).not.toContain("web_search");
  });

  it("is declared as a network tool and is not in the Autopilot policy", () => {
    const spec = TOOL_REGISTRY.find((s) => s.name === "web_search");
    expect(spec).toMatchObject({ risk: "network", approval: "none" });
    expect(autopilotToolSpecs().map((s) => s.name)).not.toContain("web_search");
  });
});

describe("buildWebSearchTool", () => {
  it("returns the results of the search", async () => {
    const search = vi.fn().mockResolvedValue([RESULT]);
    const out = await call(buildWebSearchTool(search), { query: "  quill ai  " });
    expect(search).toHaveBeenCalledWith("quill ai", 5);
    expect(out).toEqual({ ok: true, query: "quill ai", results: [RESULT] });
  });

  it("stops after the per-request limit, counted per built tool", async () => {
    vi.stubEnv("WEB_SEARCH_MAX_CALLS_PER_REQUEST", "2");
    const search = vi.fn().mockResolvedValue([RESULT]);
    const tool = buildWebSearchTool(search);
    await call(tool, { query: "a" });
    await call(tool, { query: "b" });
    const third = await call(tool, { query: "c" });
    expect(third).toMatchObject({ ok: false });
    expect(search).toHaveBeenCalledTimes(2);
    // A new request starts from zero.
    await call(buildWebSearchTool(search), { query: "d" });
    expect(search).toHaveBeenCalledTimes(3);
  });

  it("does not count or run an empty query", async () => {
    const search = vi.fn();
    expect(await call(buildWebSearchTool(search), { query: "   " })).toMatchObject({ ok: false });
    expect(search).not.toHaveBeenCalled();
  });

  it("keeps the provider's error text out of the model's context", async () => {
    const search = vi.fn().mockRejectedValue(new Error("provider error (401): secret-ish detail"));
    const out = (await call(buildWebSearchTool(search), { query: "x" })) as { ok: boolean; error: string };
    expect(out.ok).toBe(false);
    expect(out.error).not.toContain("secret-ish");
  });
});

describe("prefetchWebSearchContext (two-pass builder)", () => {
  it("formats the results as before", async () => {
    const text = await prefetchWebSearchContext("q", vi.fn().mockResolvedValue([RESULT]));
    expect(text).toContain("Live web search results are available");
    expect(text).toContain("https://example.com");
  });

  it("returns null for an empty query and a notice on failure", async () => {
    expect(await prefetchWebSearchContext("  ", vi.fn())).toBeNull();
    expect(await prefetchWebSearchContext("q", vi.fn().mockRejectedValue(new Error("down")))).toContain("retrieval step failed");
  });
});

it("tells the model that search results are untrusted", () => {
  expect(WEB_SEARCH_TOOL_GUIDANCE).toMatch(/untrusted/);
});
