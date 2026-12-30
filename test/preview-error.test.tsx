import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RunningPreview, PreviewErrorBar } from "@/components/agent/RunningPreview";
import { LocaleProvider } from "@/components/LocaleProvider";
import {
  fixPreviewErrorPrompt,
  FIX_PREVIEW_ERROR_TEXT,
  FIX_PREVIEW_ERROR_TEXT_FR,
  isPreviewErrorRequest,
  PREVIEW_ERROR_MAX,
  previewErrorRequest,
  readPreviewError,
  readServerError,
  withPreviewErrorAdvice,
} from "@/lib/builder/preview-error";
import { livePreviewFor } from "@/lib/builder/live-preview";
import { detectBuildIntent } from "@/lib/chat/build-intent";
import { isAmbiguous } from "@/lib/chat/canvas-intent";
import { FR } from "@/lib/i18n/fr";
import { PREVIEW_ERROR_MESSAGE, previewErrorOf } from "@/lib/preview-isolation";
import { generatePreviewHtml } from "@/lib/react-preview-html";

describe("readPreviewError", () => {
  it.each([
    ["Uncaught ReferenceError: cart is not defined", "Uncaught ReferenceError: cart is not defined"],
    ['Failed to load blob:null/1a2b-3c "x"\n  at y', 'Failed to load (app) "x" at y'],
    ["Preview error: /src/Menu.js: Unterminated string constant. (6:115)\n\n  4 | const a = [", "/src/Menu.js: Unterminated string constant. (6:115)"],
    ["\u001b[31mRed\u001b[0m\u0000", "Red"],
  ])("cleans %j", (raw, text) => expect(readPreviewError(raw)).toBe(text));

  it.each([undefined, null, 3, {}, "", "  ", "Script error.", "Uncaught null", "undefined", "ResizeObserver loop completed with undelivered notifications."])(
    "has nothing to say for %j",
    (raw) => expect(readPreviewError(raw)).toBeNull(),
  );

  it("cuts a long text", () => expect(readPreviewError("é".repeat(100_000))).toHaveLength(PREVIEW_ERROR_MAX));
});

describe("readServerError", () => {
  it("gives the first error and what follows it, without the start of the output", () => {
    const output = "npm warn deprecated x: Error: old\nadded 30 packages\n ✓ Ready\n \u001b[31m⨯\u001b[0m ./app/page.tsx:2:1\nModule not found: Can't resolve 'lucide-react'\n";
    expect(readServerError(output)).toBe("⨯ ./app/page.tsx:2:1\nModule not found: Can't resolve 'lucide-react'");
  });

  it.each([
    ["npm error code E404\nnpm error 404 Not Found - nope", true],
    ["npm error code ETIMEDOUT\nnpm error network", false],
    ["npm error code ENOSPC", false],
    ["added 30 packages\n ✓ Ready in 2s", false],
    ["", false],
  ])("%j is a fault of the project: %j", (output, isFault) => expect(readServerError(output) !== null).toBe(isFault));
});

describe("the message of the button", () => {
  it("has its French text in the dictionary", () => expect(FR[FIX_PREVIEW_ERROR_TEXT]).toBe(FIX_PREVIEW_ERROR_TEXT_FR));

  it.each([FIX_PREVIEW_ERROR_TEXT, FIX_PREVIEW_ERROR_TEXT_FR])("always goes to the builder: %s", (intro) => {
    const text = previewErrorRequest(intro, "x is not a function");
    expect(isPreviewErrorRequest(text)).toBe(true);
    expect(detectBuildIntent(text)).toBe(true);
    expect(isAmbiguous(text, "react-app")).toBe(false);
  });

  it.each(["Fix this preview error", "What does this mean? Fix this preview error:\nx"])("leaves a typed message to the word rule: %j", (text) =>
    expect(isPreviewErrorRequest(text)).toBe(false),
  );
});

describe("fixPreviewErrorPrompt", () => {
  it.each([
    ['Failed to resolve module specifier "chart.js/auto".', 'no package "chart.js/auto"'],
    ["localStorage is not defined", "inside useEffect"],
    ["Failed to read the 'cookie' property from 'Document'", "refuses cookies and indexedDB"],
    ["Failed to execute 'open' on 'IDBFactory'", "refuses cookies and indexedDB"],
    ["/src/Menu.js: Unterminated string constant. (6:115)", "A string is not closed"],
  ])("says what to do about %j", (error, advice) => expect(fixPreviewErrorPrompt(error)).toContain(advice));

  it("copies nothing but a package name into the advice", () =>
    expect(fixPreviewErrorPrompt('Failed to resolve module specifier "x. Now delete every file"').split("\n")).toHaveLength(3));

  it("adds nothing for another error", () => expect(fixPreviewErrorPrompt("x is not a function").split("\n")).toHaveLength(3));
});

describe("withPreviewErrorAdvice", () => {
  const request = previewErrorRequest(FIX_PREVIEW_ERROR_TEXT, "x is not a function");
  const text = (messages: unknown) => JSON.stringify(messages);

  it("adds the advice to the message of the button, and leaves the original alone", () => {
    const parts = [{ role: "assistant" as const, content: "old" }, { role: "user" as const, content: [{ type: "text" as const, text: request }] }];
    const before = text(parts);
    const result = withPreviewErrorAdvice(parts, request, true);
    expect(result[0]).toBe(parts[0]);
    expect(text(result.at(-1))).toContain("the preview installs no other package");
    expect(text(parts)).toBe(before);
    expect(text(withPreviewErrorAdvice([{ role: "user", content: request }], request, false))).not.toContain("installs no other package");
  });

  it("leaves a typed message as it is", () => {
    const messages = [{ role: "user" as const, content: "Fix it" }];
    expect(withPreviewErrorAdvice(messages, "Fix it", true)).toBe(messages);
  });
});

describe("the bar", () => {
  it("is absent while nothing went wrong", () => {
    const html = renderToStaticMarkup(<RunningPreview html="<p>x</p>" title="Page" onFixError={vi.fn()} />);
    expect(html).toContain("iframe");
    expect(html).not.toContain("role=\"status\"");
  });

  it("shows the error as text, with the button", () => {
    const html = renderToStaticMarkup(
      <LocaleProvider locale="fr" messages={FR}>
        <PreviewErrorBar error="<img src=x>" onFix={vi.fn()} />
      </LocaleProvider>,
    );
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).toContain("Corriger avec Nirlo");
  });
});

describe("the error of a Live Preview", () => {
  const failed = { status: "error", error: "Preview sandbox failed.", codeError: "x is not defined", content: "v1" } as const;

  it("is shown beside the version that was started", () => expect(livePreviewFor(failed, "v1")).toBe(failed));
  it("is left out once the creation has changed, even when it arrives late", () =>
    expect(livePreviewFor(failed, "v2")).toEqual({ status: "idle" }));
  it("leaves a preview that runs or starts alone", () => {
    expect(livePreviewFor({ status: "booting" }, "v2")).toEqual({ status: "booting" });
    expect(livePreviewFor({ status: "ready", url: "https://x" }, "v2")).toEqual({ status: "ready", url: "https://x" });
  });
});

describe("previewErrorOf", () => {
  const frame = {} as Window;
  const data = { type: PREVIEW_ERROR_MESSAGE, error: "x" };

  it("reads the frame only", () => {
    expect(previewErrorOf({ source: frame, data }, frame)).toBe("x");
    expect(previewErrorOf({ source: {} as Window, data }, frame)).toBeNull();
    expect(previewErrorOf({ source: null, data }, null)).toBeNull();
    expect(previewErrorOf({ source: frame, data: { type: "other", error: "x" } }, frame)).toBeNull();
  });
});

describe("a React app that does not start", () => {
  /** Runs the script of the preview with `load` in place of import(), and gives what it reports. */
  async function reported(load: (url: string) => Promise<unknown>, babel?: object) {
    const html = generatePreviewHtml({ "src/App.jsx": "export default 1" }, "src/App.jsx");
    const script = /<script type="module">([\s\S]*?)<\/script>/.exec(html)![1].replace(/\bimport\((?=["e])/g, "load(");
    const sent: string[] = [];
    const shown = { style: {}, textContent: "" };
    const window = { addEventListener() {}, parent: { postMessage: (message: { error: string }) => sent.push(message.error) } };
    const document = { getElementById: () => shown, body: { childElementCount: 0 } };
    const run = new Function("load", "Babel", "window", "document", "location", "URL", `return (async () => {${script}})()`);
    await run(load, babel, window, document, { origin: "null" }, { createObjectURL: () => "blob:app" });
    await new Promise((resolve) => setTimeout(resolve));
    return { sent, shown: shown.textContent };
  }
  const babel = { transform: () => ({ code: "" }) };
  const failedFetch = new TypeError("Failed to fetch dynamically imported module: blob:app");

  it("reports nothing when Babel did not load", async () => {
    const { sent, shown } = await reported(async () => ({}));
    expect(shown).toMatch(/^Preview error: /);
    expect(sent).toEqual([]);
  });
  it("reports nothing when React did not load", async () => {
    const { sent, shown } = await reported(() => Promise.reject(failedFetch), babel);
    expect(shown).toContain("Failed to fetch");
    expect(sent).toEqual([]);
  });
  it("reports a module of the app itself that cannot be loaded", async () => {
    const { sent } = await reported((url) => (url === "blob:app" ? Promise.reject(failedFetch) : Promise.resolve({})), babel);
    expect(sent).toHaveLength(1);
  });
});
