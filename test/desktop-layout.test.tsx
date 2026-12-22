import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalDetail } from "@/components/approvals/ApprovalDetail";
import type { ApprovalWorkflow } from "@/lib/autopilot/pending-approvals";
import { MODES } from "@/components/agent/TaskInput";
import { DailyLimits } from "@/components/settings/DailyLimits";
import { DEFAULT_SECTION, SETTINGS_SECTIONS, sectionFromHash } from "@/lib/settings/sections";
import { CANVAS_WIDTH, clampCanvasWidth } from "@/lib/ui-layout";

const limits = { fast: 80, thinking: 40, advanced: 120 };

describe("DailyLimits", () => {
  it("promises a free account no message in the paid modes", () => {
    const html = renderToStaticMarkup(<DailyLimits limits={limits} canUsePaidModes={false} />);
    expect(html).toContain("80 a day");
    expect(html).not.toContain("40 a day");
    expect(html).not.toContain("120 a day");
    expect(html.match(/With the Pro plan/g)).toHaveLength(2);
  });

  it("shows every limit to a paid account", () => {
    const html = renderToStaticMarkup(<DailyLimits limits={limits} canUsePaidModes />);
    for (const limit of [80, 40, 120]) expect(html).toContain(`${limit} a day`);
    expect(html).not.toContain("With the Pro plan");
  });

  it("names the modes like the chat does", () => {
    const html = renderToStaticMarkup(<DailyLimits limits={limits} canUsePaidModes />);
    expect(MODES.map((mode) => mode.label)).toEqual(["Auto", "Fast", "Think", "Pro"]);
    for (const { id, label } of MODES) if (id !== "auto") expect(html).toContain(`>${label}<`);
  });
});

describe("settings sections", () => {
  it("opens the section of the address, and the default one for anything else", () => {
    for (const id of SETTINGS_SECTIONS) expect(sectionFromHash(`#${id}`)).toBe(id);
    for (const hash of ["", "#", "#unknown", "#constructor"]) expect(sectionFromHash(hash)).toBe(DEFAULT_SECTION);
  });
});

describe("Canvas width", () => {
  it("leaves room for the chat and for the Canvas", () => {
    expect(clampCanvasWidth(5)).toBe(CANVAS_WIDTH.min);
    expect(clampCanvasWidth(95)).toBe(CANVAS_WIDTH.max);
    expect(clampCanvasWidth(50.4)).toBe(50);
    expect(clampCanvasWidth(Number("not a number"))).toBe(CANVAS_WIDTH.default);
  });
});

describe("ApprovalDetail", () => {
  const workflow: ApprovalWorkflow = {
    id: "w1",
    name: "Morning brief",
    mode: "active",
    lastRunStatus: "refused",
    prompt: "Summarise the news.",
    cronExpression: "0 8 * * *",
    timezone: "UTC",
    status: "active",
    nextRunAt: "2026-12-23T08:00:00.000Z",
  };
  const render = (kind: "policy" | "dry-run") =>
    renderToStaticMarkup(
      <ApprovalDetail
        workflow={workflow}
        kind={kind}
        text="why"
        action="Approve"
        runs={null}
        saving={false}
        disabled={false}
        onApprove={() => {}}
      />,
    );

  it("announces no next run while the workflow waits for its owner", () => {
    expect(render("policy")).toContain("On hold until you approve");
    expect(render("dry-run")).not.toContain("On hold until you approve");
  });

  it("shows what will run and when", () => {
    const html = render("policy");
    expect(html).toContain("Summarise the news.");
    expect(html).toContain("Every day at");
  });
});

describe("Pro offer in the settings", () => {
  it("never promises unlimited messages: Pro has a daily limit", () => {
    const source = readFileSync(path.resolve(__dirname, "../src/components/ui/SettingsModal.tsx"), "utf8");
    expect(source).not.toMatch(/unlimited/i);
    expect(source).toContain("usageData.limits.advanced");
  });
});
