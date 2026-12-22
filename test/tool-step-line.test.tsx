import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";

const render = (state: string, extra: object) =>
  renderToStaticMarkup(
    createElement(RealMessageBubble, {
      message: {
        id: "m1",
        role: "assistant",
        parts: [
          { type: "tool-webSearch", toolCallId: "t1", state, input: { query: "refund rules" }, ...extra },
          { type: "text", text: "Harbor Supply is the safest." },
        ],
      } as unknown as UIMessage,
    }),
  );

describe("a tool step in an answer", () => {
  it("is one line that names the step, with its details folded", () => {
    const html = render("output-available", { output: { found: "folded-output" } });
    expect(html).toContain("Search &quot;refund rules&quot;");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("folded-output");
    expect(html).toContain("Harbor Supply is the safest.");
  });

  it("says in words that a step failed", () => {
    expect(render("output-error", { errorText: "timeout" })).toContain("Failed");
  });
});
