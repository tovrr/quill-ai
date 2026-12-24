import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApprovalDetail, type ApprovalRun } from "@/components/approvals/ApprovalDetail";
import { clampedTextLabel, isTextCut } from "@/components/ui/clamped-text";

vi.mock("@/components/ui/clamped-text", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/clamped-text")>()),
  ClampedText: ({ text }: { text: string }) => <mark>{text}</mark>,
}));

describe("the button under a clamped text", () => {
  it("is shown only for a text that is cut, and stays while the text is open", () => {
    expect(clampedTextLabel({ isCut: false, open: false })).toBeNull();
    expect(clampedTextLabel({ isCut: true, open: false })).toBe("Show all");
    expect(clampedTextLabel({ isCut: true, open: true })).toBe("Show less");
    // Open, nothing is cut any more: the user must still be able to close it.
    expect(clampedTextLabel({ isCut: false, open: true })).toBe("Show less");
  });

  it("counts a text as cut when it overflows by more than a rounding pixel", () => {
    expect(isTextCut({ scrollHeight: 32, clientHeight: 32 })).toBe(false);
    expect(isTextCut({ scrollHeight: 33, clientHeight: 32 })).toBe(false);
    expect(isTextCut({ scrollHeight: 48, clientHeight: 32 })).toBe(true);
  });
});

describe("the results of Autopilot use it", () => {
  it("in Approvals > Review: the summary, or the error of a failed run", () => {
    const run = (id: string, patch: Partial<ApprovalRun>): ApprovalRun => ({
      id,
      workflowId: "w1",
      status: "success",
      summary: "The weekly update",
      errorMessage: null,
      startedAt: "2026-12-21T00:00:00.000Z",
      ...patch,
    });
    const html = renderToStaticMarkup(
      <ApprovalDetail
        workflow={{
          id: "w1",
          name: "Weekly update",
          prompt: "Draft a weekly update",
          cronExpression: "0 9 * * 1",
          timezone: "UTC",
          status: "active",
          mode: "observe",
          lastRunStatus: "success",
          nextRunAt: null,
        }}
        kind="dry-run"
        text=""
        action="Turn on"
        runs={[run("r1", {}), run("r2", { status: "failed", errorMessage: "The model did not answer" })]}
        saving={false}
        disabled={false}
        onApprove={() => {}}
      />,
    );
    expect(html).toContain("<mark>The weekly update</mark>");
    expect(html).toContain("<mark>The model did not answer</mark>");
  });

  // The page loads its runs in an effect, which a server render does not run: its source is read.
  it("in Agents > Run history", () => {
    const source = readFileSync(join(__dirname, "../src/app/autopilot/page.tsx"), "utf8");
    expect(source.slice(source.indexOf('{t("Run history")}</h2>'))).toMatch(/<ClampedText text=\{runText\(run\.summary\)\}/);
  });
});
