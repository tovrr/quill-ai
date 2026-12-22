import { existsSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MOBILE_TABS, MobileTabBar } from "@/components/layout/MobileTabBar";
import { approvalPatch, pendingApprovals, type ApprovalWorkflow } from "@/lib/autopilot/pending-approvals";

const location = vi.hoisted(() => ({ pathname: "/agent" }));
vi.mock("next/navigation", () => ({ usePathname: () => location.pathname }));

afterEach(() => {
  location.pathname = "/agent";
});

describe("MobileTabBar", () => {
  it("shows four labelled tabs and marks only the current one", () => {
    location.pathname = "/approvals";
    const html = renderToStaticMarkup(<MobileTabBar />);
    expect(MOBILE_TABS.map((tab) => tab.label)).toEqual(["Chat", "Agents", "Approvals", "Settings"]);
    for (const { label } of MOBILE_TABS) expect(html).toContain(label);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/approvals"|<a[^>]*href="\/approvals"[^>]*aria-current="page"/);
  });

  it("leads only to pages that exist", () => {
    for (const { href } of MOBILE_TABS) {
      expect(existsSync(path.resolve(__dirname, `../src/app${href}/page.tsx`)), href).toBe(true);
    }
  });
});

describe("pendingApprovals", () => {
  const workflow = (id: string, over: Partial<ApprovalWorkflow>): ApprovalWorkflow => ({
    id,
    name: id,
    mode: "active",
    lastRunStatus: null,
    ...over,
  });

  it("separates refused workflows from dry runs and leaves the others out", () => {
    const result = pendingApprovals([
      workflow("refused", { lastRunStatus: "refused" }),
      workflow("dry", { mode: "observe", lastRunStatus: "success" }),
      workflow("refused-dry", { mode: "observe", lastRunStatus: "refused" }),
      workflow("running", { lastRunStatus: "success" }),
      workflow("failed", { lastRunStatus: "failed" }),
    ]);
    expect(result.blocked.map((w) => w.id)).toEqual(["refused", "refused-dry"]);
    expect(result.dryRuns.map((w) => w.id)).toEqual(["dry"]);
  });

  it("approving a policy never turns a dry run on", () => {
    expect(approvalPatch("policy")).toEqual({ approvePolicy: true });
    expect(approvalPatch("dry-run")).toEqual({ mode: "active" });
  });
});
