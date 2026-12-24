import { readFileSync } from "node:fs";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import PricingPage from "@/app/pricing/page";
import { WorkflowExamples } from "@/components/autopilot/WorkflowExamples";
import { Button } from "@/components/ui/button";
import { fillFromExample, WORKFLOW_EXAMPLES } from "@/lib/autopilot/examples";
import { describeCron } from "@/lib/autopilot/natural-language";
import { AUTOPILOT_TOOL_ALLOWLIST } from "@/lib/autopilot/tool-policy";
import { normalizeCronExpression } from "@/lib/extensions/autopilot";
import { inEnglish } from "@/lib/i18n/translate";

// Some tests call the component as a function, where a hook cannot run.
vi.mock("@/components/LocaleProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/LocaleProvider")>()),
  useT: () => inEnglish,
}));

type ButtonElement = ReactElement<{ onClick: () => void }>;

/** The buttons of a rendered tree, in order. The tests run without a DOM. */
function buttonsIn(node: ReactNode): ButtonElement[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    return child.type === Button ? [child as unknown as ButtonElement] : buttonsIn(child.props.children);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("Autopilot examples", () => {
  it.each(WORKFLOW_EXAMPLES.map((e) => [e.name, e] as const))("%s has a schedule the server accepts", (_name, example) => {
    expect(normalizeCronExpression(example.cronExpression)).toBe(example.cronExpression);
    expect(describeCron(example.cronExpression)).toBeTruthy();
  });

  it("asks for nothing Autopilot cannot do while it has no tool", () => {
    expect(AUTOPILOT_TOOL_ALLOWLIST).toEqual([]);
    const page = readFileSync("src/app/autopilot/page.tsx", "utf8");
    const placeholders = [...page.matchAll(/placeholder=\{t\("([^"]*)"\)\}/g)].map((m) => m[1]);
    expect(placeholders).toContain("Client update");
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

describe("Picking an example", () => {
  it("passes the example of the button that was clicked", () => {
    const onPick = vi.fn();
    const buttons = buttonsIn(WorkflowExamples({ onPick }));
    expect(buttons).toHaveLength(WORKFLOW_EXAMPLES.length);
    buttons.forEach((button, i) => {
      button.props.onClick();
      expect(onPick).toHaveBeenLastCalledWith(WORKFLOW_EXAMPLES[i]);
    });
    expect(onPick).toHaveBeenCalledTimes(WORKFLOW_EXAMPLES.length);
  });

  it("fills name, prompt and schedule, keeps the timezone, and sends nothing", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const before = { name: "", prompt: "", cronExpression: "0 8 * * *", timezone: "Europe/Brussels" };
    for (const example of WORKFLOW_EXAMPLES) {
      const pick = vi.fn();
      buttonsIn(WorkflowExamples({ onPick: pick }))[WORKFLOW_EXAMPLES.indexOf(example)].props.onClick();
      expect(fillFromExample(before, pick.mock.calls[0][0])).toEqual({
        name: example.name,
        prompt: example.prompt,
        cronExpression: example.cronExpression,
        timezone: "Europe/Brussels",
      });
    }
    expect(before.name).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Pricing", () => {
  it("does not call a plan popular before anyone has bought it", () => {
    expect(renderToStaticMarkup(<PricingPage />)).not.toMatch(/most popular/i);
  });
});
