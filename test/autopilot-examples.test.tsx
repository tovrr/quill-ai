import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PricingPage from "@/app/pricing/page";
import { WorkflowExamples } from "@/components/autopilot/WorkflowExamples";
import { WORKFLOW_EXAMPLES } from "@/lib/autopilot/examples";
import { describeCron } from "@/lib/autopilot/natural-language";
import { AUTOPILOT_TOOL_ALLOWLIST } from "@/lib/autopilot/tool-policy";
import { normalizeCronExpression } from "@/lib/extensions/autopilot";

describe("Autopilot examples", () => {
  it.each(WORKFLOW_EXAMPLES.map((e) => [e.name, e] as const))("%s has a schedule the server accepts", (_name, example) => {
    expect(normalizeCronExpression(example.cronExpression)).toBe(example.cronExpression);
    expect(describeCron(example.cronExpression)).toBeTruthy();
  });

  it("asks for nothing Autopilot cannot do while it has no tool", () => {
    expect(AUTOPILOT_TOOL_ALLOWLIST).toEqual([]);
    const page = readFileSync("src/app/autopilot/page.tsx", "utf8");
    const placeholders = [...page.matchAll(/placeholder="([^"]*)"/g)].map((m) => m[1]);
    for (const text of [...WORKFLOW_EXAMPLES.map((e) => e.prompt), ...placeholders]) {
      expect(text).not.toMatch(/\b(news|latest|search|web page|website|inbox|calendar)\b/i);
    }
  });

  it("shows one button for each example", () => {
    const html = renderToStaticMarkup(<WorkflowExamples onPick={() => {}} />);
    expect(html.match(/<button/g)).toHaveLength(WORKFLOW_EXAMPLES.length);
    for (const { name, description } of WORKFLOW_EXAMPLES) {
      expect(html).toContain(name);
      expect(html).toContain(description);
    }
  });
});

describe("Pricing", () => {
  it("does not call a plan popular before anyone has bought it", () => {
    expect(renderToStaticMarkup(<PricingPage />)).not.toMatch(/most popular/i);
  });
});
