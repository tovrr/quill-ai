import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "@/lib/clipboard";
import { viewportFitFor } from "@/lib/mobile-app";

const g = globalThis as Record<string, unknown>;
const saved = { window: g.window, navigator: g.navigator, document: g.document };

function setNavigatorClipboard(writeText?: (text: string) => Promise<void>) {
  Object.defineProperty(globalThis, "navigator", {
    value: writeText ? { clipboard: { writeText } } : {},
    configurable: true,
    writable: true,
  });
}

function fakeDocument(execResult: boolean | "throw") {
  const area = {
    value: "",
    style: {} as Record<string, string>,
    setAttribute: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
  };
  const doc = {
    createElement: vi.fn(() => area),
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
    execCommand: vi.fn(() => {
      if (execResult === "throw") throw new Error("no");
      return execResult;
    }),
  };
  g.document = doc;
  return { doc, area };
}

afterEach(() => {
  g.window = saved.window;
  Object.defineProperty(globalThis, "navigator", { value: saved.navigator, configurable: true, writable: true });
  g.document = saved.document;
});

describe("copyText", () => {
  it("uses the native Capacitor clipboard first in the app", async () => {
    const write = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    g.window = { Capacitor: { isNativePlatform: () => true, Plugins: { Clipboard: { write } } } };
    setNavigatorClipboard(writeText);
    expect(await copyText("hello")).toBe(true);
    expect(write).toHaveBeenCalledWith({ string: "hello" });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("falls back to the web Clipboard API when the native plugin fails", async () => {
    const writeText = vi.fn(async () => {});
    g.window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: { Clipboard: { write: vi.fn(async () => Promise.reject(new Error("denied"))) } },
      },
    };
    setNavigatorClipboard(writeText);
    expect(await copyText("hello")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("ignores the plugin in a normal browser", async () => {
    const write = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    g.window = { Capacitor: { isNativePlatform: () => false, Plugins: { Clipboard: { write } } } };
    setNavigatorClipboard(writeText);
    expect(await copyText("x")).toBe(true);
    expect(write).not.toHaveBeenCalled();
  });

  it("falls back to execCommand when the Clipboard API rejects (WebView)", async () => {
    g.window = {};
    setNavigatorClipboard(vi.fn(async () => Promise.reject(new Error("NotAllowedError"))));
    const { doc, area } = fakeDocument(true);
    expect(await copyText("table text")).toBe(true);
    expect(area.value).toBe("table text");
    expect(doc.execCommand).toHaveBeenCalledWith("copy");
    expect(doc.body.removeChild).toHaveBeenCalledWith(area);
  });

  it("returns false when nothing works, so the UI does not say Copied", async () => {
    g.window = {};
    setNavigatorClipboard();
    const { doc, area } = fakeDocument("throw");
    expect(await copyText("x")).toBe(false);
    expect(doc.body.removeChild).toHaveBeenCalledWith(area);
  });
});

describe("viewportFitFor", () => {
  it("keeps cover for browsers and uses auto in the Android app", () => {
    expect(viewportFitFor(null)).toBe("cover");
    expect(viewportFitFor("Mozilla/5.0 (Linux; Android 16) Chrome/143 Mobile Safari/537.36")).toBe("cover");
    expect(viewportFitFor("Mozilla/5.0 (Linux; Android 16; wv) Chrome/143 Mobile Safari/537.36 QuillAndroid/1.0")).toBe(
      "auto",
    );
  });
});

describe("tableToTsv", () => {
  it("gives one line per row, tab-separated, inline markdown removed", async () => {
    const { tableToTsv } = await import("@/lib/ai/markdown-table");
    expect(
      tableToTsv({
        header: ["**Tool**", "Price"],
        rows: [
          ["[Quill](https://quill.ai)", "`$29`"],
          ["Multi\tcell", "a\nb"],
        ],
      }),
    ).toBe("Tool\tPrice\nQuill\t$29\nMulti cell\ta b");
  });
});

describe("tableToTsv in a spreadsheet", () => {
  it("quotes cells with double quotes so Excel keeps one value per cell", async () => {
    const { tableToTsv } = await import("@/lib/ai/markdown-table");
    expect(tableToTsv({ header: ["Name"], rows: [['The "Pro" plan']] })).toBe('Name\n"The ""Pro"" plan"');
  });

  it("keeps formula-like text as text but leaves numbers alone", async () => {
    const { tableToTsv } = await import("@/lib/ai/markdown-table");
    expect(
      tableToTsv({ header: ["A", "B", "C", "D"], rows: [["=SUM(A1:A9)", "-5", "+3.2%", "@here"]] }),
    ).toBe("A\tB\tC\tD\n'=SUM(A1:A9)\t-5\t+3.2%\t'@here");
  });
});
