import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolApprovalCard, type ToolApprovalResponder } from "@/components/agent/ToolApprovalCard";
import { AgentRequestCard, NothingWaiting } from "@/components/approvals/AgentApprovals";
import { ApprovalDetail } from "@/components/approvals/ApprovalDetail";
import { ApprovalCard } from "@/components/autopilot/ApprovalCard";
import { AgentBee, Miella } from "@/components/ui/Miella";
import type { AgentsState } from "@/lib/agent/control";
import type { ApprovalKind, ApprovalWorkflow } from "@/lib/autopilot/pending-approvals";
import { agentBeeLayers, miellaLayers, SOURCE_BEES } from "@/lib/mascot/miella-art";

const css = readFileSync(join(__dirname, "../src/app/globals.css"), "utf8");
const [lightCss, darkCss] = css.split("\n.dark {") as [string, string];

function token(name: string, dark: boolean): string {
  const find = (part: string) => part.match(new RegExp(`--color-quill-${name}: (#[0-9a-f]{6});`))?.[1];
  const value = (dark ? find(darkCss) : undefined) ?? find(lightCss);
  if (!value) throw new Error(`No token ${name}`);
  return value;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

describe("honey colours", () => {
  it.each([false, true])("stay readable (dark theme: %s)", (dark) => {
    expect(contrast(token("text", dark), token("honey-soft", dark))).toBeGreaterThanOrEqual(4.5);
    for (const surface of ["bg", "surface", "surface-2"]) {
      expect(contrast(token("honey-text", dark), token(surface, dark)), surface).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("Miella", () => {
  it("has two faces and is hidden from screen readers", () => {
    expect(miellaLayers("waiting")).not.toEqual(miellaLayers("happy"));
    expect(renderToStaticMarkup(createElement(Miella, { mood: "happy" }))).toContain('aria-hidden="true"');
  });

  it("gives each agent its own colour", () => {
    const drawings = (["blue", "violet", "green"] as const).map((color) => JSON.stringify(agentBeeLayers(color)));
    expect(new Set(drawings).size).toBe(3);
    expect(renderToStaticMarkup(createElement(AgentBee, { color: "blue" }))).toContain('aria-hidden="true"');
  });

  it("marks the agents in the activity log, not the person's own changes", () => {
    expect(SOURCE_BEES).toEqual({ chat: "blue", autopilot: "violet", "claude-code": "green" });
  });

  it("stands on a chat approval only while it can be answered", () => {
    const onRespond: ToolApprovalResponder = () => {};
    const card = (state: string) =>
      renderToStaticMarkup(createElement(ToolApprovalCard, { toolName: "send_email", state, approvalId: "a", onRespond }));
    const old = renderToStaticMarkup(
      createElement(ToolApprovalCard, { toolName: "send_email", state: "approval-requested", approvalId: "a" }),
    );
    expect(old).not.toContain("quill-honey");
    expect(old).not.toContain("<svg");
    expect(old).not.toContain("<button");
    expect(card("approval-requested")).toContain("bg-quill-honey-soft");
    expect(card("approval-requested")).toContain("<svg");
    expect(card("approval-responded")).not.toContain("quill-honey");
    expect(card("approval-responded")).not.toContain("<svg");
  });

  it("stands on an action of Claude Code that waits", () => {
    const html = renderToStaticMarkup(
      createElement(AgentRequestCard, {
        request: {
          id: "r1", agentId: "a1", agentName: "Laptop", risks: ["push"], lines: ["git push"],
          expiresAt: "2026-12-26T10:00:00Z",
        } as unknown as Parameters<typeof AgentRequestCard>[0]["request"],
        busy: false,
        onAnswer: () => {},
      }),
    );
    expect(html).toContain("bg-quill-honey-soft");
    expect(html).toContain("<svg");
  });

  it("marks a blocked workflow, not a dry run", () => {
    const workflow = {
      id: "w1", name: "Report", prompt: "Write it", cronExpression: "0 9 * * *", timezone: "UTC",
    } as ApprovalWorkflow;
    const card = (kind: ApprovalKind) =>
      renderToStaticMarkup(createElement(ApprovalCard, { workflow, kind, busyId: null, onApprove: () => {} }));
    expect(card("policy")).toContain("bg-quill-honey-soft");
    expect(card("dry-run")).not.toContain("quill-honey");
    const detail = (kind: ApprovalKind) =>
      renderToStaticMarkup(
        createElement(ApprovalDetail, {
          workflow, kind, text: "Approve", action: "Approve", runs: null, saving: false, disabled: false, onApprove: () => {},
        }),
      );
    expect(detail("policy")).toContain("bg-quill-honey-soft");
    expect(detail("dry-run")).not.toContain("quill-honey");
  });

  it("says that nothing waits only once the agents are loaded", () => {
    const empty = { agents: [], requests: [] } as unknown as AgentsState;
    const busy = { agents: [], requests: [{}] } as unknown as AgentsState;
    const page = (agents: AgentsState | null, failed: boolean) =>
      renderToStaticMarkup(createElement(NothingWaiting, { agents, failed }));
    expect(page(empty, false)).toContain("Miella is guarding the door.");
    expect(page(null, false)).toContain("Loading…");
    for (const other of [page(null, false), page(null, true), page(empty, true), page(busy, false)]) {
      expect(other).not.toContain("Nothing is waiting");
      expect(other).not.toContain("<svg");
    }
  });
});
