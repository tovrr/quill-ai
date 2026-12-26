import { existsSync, globSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalCard } from "@/components/autopilot/ApprovalCard";
import { MOBILE_TABS, MobileTabBar } from "@/components/layout/MobileTabBar";
import { SettingsIndex } from "@/components/settings/SettingsIndex";
import { SettingsModal } from "@/components/ui/SettingsModal";
import {
  approvalPatch,
  approvalQuestion,
  loadApprovalWorkflows,
  pendingApprovals,
  sendApproval,
  type ApprovalWorkflow,
} from "@/lib/autopilot/pending-approvals";
import { initialSettingsView, settingsViewAfterBack } from "@/lib/settings/window-view";

const location = vi.hoisted(() => ({ pathname: "/agent" }));
vi.mock("next/navigation", () => ({ usePathname: () => location.pathname, useRouter: () => ({ push: vi.fn() }) }));
// A portal renders nothing on the server: show the window in place.
vi.mock("@radix-ui/react-dialog", async (importOriginal) => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  return { ...(await importOriginal<object>()), Portal: Pass, Overlay: Pass, Content: Pass };
});

afterEach(() => {
  location.pathname = "/agent";
  vi.unstubAllGlobals();
});

const workflow = (id: string, over: Partial<ApprovalWorkflow> = {}): ApprovalWorkflow => ({
  id,
  name: id,
  prompt: "Summarize the news",
  cronExpression: "0 8 * * *",
  timezone: "UTC",
  status: "active",
  mode: "active",
  lastRunStatus: null,
  nextRunAt: null,
  ...over,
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

  it("leaves paused workflows out: they have no next run", () => {
    const result = pendingApprovals([
      workflow("refused", { status: "paused", lastRunStatus: "refused" }),
      workflow("dry", { status: "paused", mode: "observe" }),
    ]);
    expect(result).toEqual({ blocked: [], dryRuns: [] });
  });

  it("approving a policy never turns a dry run on", () => {
    expect(approvalPatch("policy")).toEqual({ approvePolicy: true });
    expect(approvalPatch("dry-run")).toEqual({ mode: "active" });
  });
});

describe("approval requests", () => {
  const answer = (body: unknown, status = 200) => {
    const fetchMock = vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("loads the workflows, and throws when the API refuses", async () => {
    answer({ workflows: [workflow("a")] });
    expect(await loadApprovalWorkflows()).toEqual([workflow("a")]);
    answer({ error: "Unauthorized" }, 401);
    await expect(loadApprovalWorkflows()).rejects.toThrow();
  });

  it("sends one approval and returns the workflow the server saved", async () => {
    const fetchMock = answer({ workflow: workflow("a", { mode: "active" }) });
    const outcome = await sendApproval(workflow("a", { mode: "observe" }), "dry-run");
    expect(outcome).toEqual({ ok: true, workflow: workflow("a", { mode: "active" }) });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/autopilot/workflows/a",
      expect.objectContaining({ method: "PATCH", body: '{"mode":"active"}' }),
    );
  });

  it("shows the API's reason, or a general text when there is none", async () => {
    answer({ error: "Workflow not found" }, 404);
    expect(await sendApproval(workflow("a"), "policy")).toEqual({ ok: false, error: "Workflow not found" });
    const general = { ok: false, error: 'Could not update "a". Please try again.' };
    answer("<html>", 502);
    expect(await sendApproval(workflow("a"), "policy")).toEqual(general);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await sendApproval(workflow("a"), "policy")).toEqual(general);
  });

  it("asks a question that names the workflow and says what happens", () => {
    expect(approvalQuestion("dry-run", "News")).toBe('Switch "News" to active? Its next run will execute for real.');
    expect(approvalQuestion("policy", "News")).toBe('Approve the current tool policy for "News" and let it run again?');
  });
});

describe("ApprovalCard", () => {
  const card = (busyId: string | null) =>
    renderToStaticMarkup(
      <ApprovalCard workflow={workflow("News", { mode: "observe" })} kind="dry-run" busyId={busyId} onApprove={() => {}} />,
    );

  it("shows the prompt and the schedule that the approval lets run", () => {
    const html = card(null);
    expect(html).toContain("Summarize the news");
    expect(html).toContain("Every day at 08:00 (UTC)");
    expect(html).toContain("Turn on");
    expect(html).not.toContain("disabled=");
  });

  it("cannot be pressed while an approval is being saved", () => {
    expect(card("News")).toContain("Saving…");
    expect(card("other")).toContain("disabled=");
  });
});

describe("settings on a phone", () => {
  it("lists every section, with the plan and the share of the budget", () => {
    const html = renderToStaticMarkup(<SettingsIndex plan="Free" usagePercent={42} />);
    for (const label of ["Agent activity", "Connections", "Daily limits", "General", "Appearance", "Privacy", "Account"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("Free · 42%");
    expect(renderToStaticMarkup(<SettingsIndex plan="Free" usagePercent={null} />)).not.toContain("%");
  });

  it("opens on the list, or on the section asked for", () => {
    const list = renderToStaticMarkup(<SettingsModal open onClose={() => {}} />);
    expect(list).not.toContain('aria-label="Back"');
    const privacy = renderToStaticMarkup(<SettingsModal open initialSection="privacy" onClose={() => {}} />);
    expect(privacy).toContain('aria-label="Back"');
    expect(privacy).toContain("Download your data");
    // Only the sections with preferences have something to save.
    expect(privacy).not.toContain("Save changes");
    expect(list).toContain("Save changes");
    expect(renderToStaticMarkup(<SettingsModal open={false} onClose={() => {}} />)).toBe("");
  });

  it("goes back to the list, or closes when it was opened on one section", () => {
    expect(initialSettingsView()).toEqual({ section: "general", detail: false });
    expect(settingsViewAfterBack({ section: "account", detail: true })).toEqual({ section: "account", detail: false });
    expect(initialSettingsView("privacy")).toEqual({ section: "privacy", detail: true });
    expect(settingsViewAfterBack({ section: "privacy", detail: true }, "privacy")).toBe("close");
  });
});

describe("the bottom bar stays still in the Android app", () => {
  // Android stretches a page that scrolls as a whole, fixed elements included.
  const screens = globSync("src/{app,components}/**/*.tsx").filter((file) => readFileSync(file, "utf8").includes("<MobileTabBar"));

  it("is a row under an area that scrolls, on every screen that shows it", () => {
    expect(screens.length).toBeGreaterThanOrEqual(10);
    for (const file of screens) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toContain("<MobileTabBar />");
      expect(source, file).toMatch(/h-dvh|h-\[100dvh\]|agent-screen/);
      if (!file.includes("agent/page")) expect(source, file).toContain("overscroll-none");
    }
  });
});
