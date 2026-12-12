import { describe, expect, it, vi } from "vitest";
import type { WebSearchItem } from "@/lib/integrations/web-search";
import {
  WEB_SEARCH_MAX_CALLS_PER_REQUEST,
  buildWebSearchTool,
  type WebSearchToolOutput,
} from "@/lib/tools/web-search";

type Executable = { execute: (input: unknown, options: unknown) => Promise<WebSearchToolOutput> };
const call = (tool: unknown, input: unknown) =>
  (tool as Executable).execute(input, { toolCallId: "t", messages: [] });

const item = (n: number): WebSearchItem => ({
  title: `Title ${n}`,
  url: `https://example.com/${n}`,
  snippet: `Snippet ${n}`,
});

describe("web_search tool", () => {
  it("returns numbered sources and the citation rule", async () => {
    const search = vi.fn(async () => [item(1), item(2)]);
    const out = await call(buildWebSearchTool(search), { query: "  quill ai  " });

    expect(search).toHaveBeenCalledWith("quill ai", 5);
    expect(out).toEqual({
      ok: true,
      query: "quill ai",
      sources: [
        { id: 1, title: "Title 1", url: "https://example.com/1", snippet: "Snippet 1" },
        { id: 2, title: "Title 2", url: "https://example.com/2", snippet: "Snippet 2" },
      ],
      citation: expect.stringContaining("[n](url)"),
    });
  });

  it("keeps numbering across the searches of a request, and a URL keeps its number", async () => {
    const search = vi.fn().mockResolvedValueOnce([item(1), item(2)]).mockResolvedValueOnce([item(2), item(3)]);
    const tool = buildWebSearchTool(search);
    await call(tool, { query: "first" });
    const second = await call(tool, { query: "second" });

    expect(second.ok && second.sources.map((s) => [s.id, s.url])).toEqual([
      [2, "https://example.com/2"],
      [3, "https://example.com/3"],
    ]);
  });

  it("caps the searches of one request", async () => {
    const search = vi.fn(async () => [item(1)]);
    const tool = buildWebSearchTool(search);
    for (let i = 0; i < WEB_SEARCH_MAX_CALLS_PER_REQUEST; i += 1) {
      expect((await call(tool, { query: `q${i}` })).ok).toBe(true);
    }
    const over = await call(tool, { query: "one more" });
    expect(over).toMatchObject({ ok: false });
    expect(search).toHaveBeenCalledTimes(WEB_SEARCH_MAX_CALLS_PER_REQUEST);
  });

  it("drops links that are not http(s)", async () => {
    const search = vi.fn(async () => [
      { title: "bad", url: "javascript:alert(1)", snippet: "" },
      { title: "data", url: "data:text/html,x", snippet: "" },
      item(4),
    ]);
    const out = await call(buildWebSearchTool(search), { query: "q" });
    expect(out.ok && out.sources.map((s) => s.url)).toEqual(["https://example.com/4"]);
  });

  it("says so when nothing is found", async () => {
    const out = await call(buildWebSearchTool(async () => []), { query: "q" });
    expect(out).toMatchObject({ ok: false, error: expect.stringContaining("No results") });
  });

  it("hides the provider's error message from the model", async () => {
    const search = vi.fn(async () => {
      throw new Error("Web search provider error (401): bad key tvly-secret");
    });
    const out = await call(buildWebSearchTool(search), { query: "q" });
    expect(out.ok).toBe(false);
    expect(JSON.stringify(out)).not.toContain("tvly-secret");
  });

  it("refuses an empty query without searching, and bounds the number of results", async () => {
    const search = vi.fn(async () => [item(1)]);
    const tool = buildWebSearchTool(search);
    expect(await call(tool, { query: "   " })).toMatchObject({ ok: false });
    await call(tool, { query: "q", maxResults: 50 });
    await call(tool, { query: "q", maxResults: 0 });
    expect(search.mock.calls.map((c) => c[1])).toEqual([8, 1]);
  });
});
