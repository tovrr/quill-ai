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
} from "@/lib/builder/preview-error";
import { detectBuildIntent } from "@/lib/chat/build-intent";
import { isAmbiguous } from "@/lib/chat/canvas-intent";
import { FR } from "@/lib/i18n/fr";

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
    ["Failed to read the 'localStorage' property from 'Window'", "refuses all browser storage"],
    ["/src/Menu.js: Unterminated string constant. (6:115)", "A string is not closed"],
  ])("says what to do about %j", (error, advice) => expect(fixPreviewErrorPrompt(error)).toContain(advice));

  it("adds nothing for another error", () => expect(fixPreviewErrorPrompt("x is not a function").split("\n")).toHaveLength(3));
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
