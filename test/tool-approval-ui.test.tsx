import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from "ai";
import { ToolApprovalCard } from "@/components/agent/ToolApprovalCard";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { APPROVAL_NOT_RUN_REASON, APPROVAL_STOPPED_REASON, denyUnfinishedApprovals } from "@/lib/ai/approval-ui";
import { canonicalizeAssistantForDisplay, hasRenderableAssistantContent } from "@/lib/ai/assistant-message-utils";
import { NO_TURN, answerStopped, endOfAnswer, questionSent } from "@/lib/chat/answer-turn";
import { extractModelMessages } from "@/lib/chat/request-utils";

const toolPart = (state: string, approval: Record<string, unknown>) => ({
  type: "tool-send_email",
  toolCallId: "call-1",
  state,
  input: { to: "a@example.com" },
  approval: { id: "approval-1", ...approval },
});

const assistantWith = (part: object): UIMessage =>
  ({ id: "a1", role: "assistant", parts: [part] }) as unknown as UIMessage;
const user: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Mail Alice" }] };

describe("ToolApprovalCard", () => {
  it("shows the call and the Approve / Deny buttons while it waits", () => {
    const html = renderToStaticMarkup(
      createElement(ToolApprovalCard, {
        toolName: "send_email",
        state: "approval-requested",
        input: { to: "a@example.com" },
        approvalId: "approval-1",
        onRespond: vi.fn(),
      }),
    );
    expect(html).toContain("send_email");
    expect(html).toContain("a@example.com");
    expect(html).toContain("needs your approval");
    expect(html).toContain(">Approve<");
    expect(html).toContain(">Deny<");
  });

  it("shows no buttons without a way to answer (not the latest message)", () => {
    const html = renderToStaticMarkup(
      createElement(ToolApprovalCard, {
        toolName: "send_email",
        state: "approval-requested",
        approvalId: "approval-1",
      }),
    );
    expect(html).not.toContain(">Approve<");
  });

  it("says what happened once answered", () => {
    const approved = renderToStaticMarkup(
      createElement(ToolApprovalCard, { toolName: "send_email", state: "approval-responded", approved: true }),
    );
    expect(approved).toContain("You approved this tool call.");
    expect(approved).not.toContain(">Approve<");

    const denied = renderToStaticMarkup(
      createElement(ToolApprovalCard, { toolName: "send_email", state: "output-denied", approved: false }),
    );
    expect(denied).toContain("You refused this tool call.");
  });
});

describe("RealMessageBubble with an approval request", () => {
  it("renders the approval card, with buttons only for the latest message", () => {
    const message = assistantWith(toolPart("approval-requested", {}));
    const latest = renderToStaticMarkup(createElement(RealMessageBubble, { message, onToolApprovalResponse: vi.fn() }));
    expect(latest).toContain("needs your approval");
    expect(latest).toContain(">Approve<");

    const older = renderToStaticMarkup(createElement(RealMessageBubble, { message }));
    expect(older).toContain("needs your approval");
    expect(older).not.toContain(">Approve<");
  });

  it("renders a denied call as refused", () => {
    const message = assistantWith(toolPart("output-denied", { approved: false }));
    expect(renderToStaticMarkup(createElement(RealMessageBubble, { message }))).toContain(
      "You refused this tool call.",
    );
  });
});

describe("an approval request without any text", () => {
  const endOf = (message: UIMessage, turn = questionSent(1000)) =>
    endOfAnswer(turn, { role: message.role, hasContent: hasRenderableAssistantContent(message) });

  it.each(["approval-requested", "approval-responded"])("is kept when the answer ends (%s)", (state) => {
    const message = assistantWith(toolPart(state, {}));
    expect(endOf(message)).toBe("keep");
    expect(endOf(message, NO_TURN)).toBe("keep");
    expect(canonicalizeAssistantForDisplay(message).parts).toEqual(message.parts);

    const dynamic = assistantWith({ ...toolPart(state, {}), type: "dynamic-tool", toolName: "send_email" });
    expect(endOf(dynamic)).toBe("keep");
  });

  it("still reports an answer that holds only finished, failed or refused tool calls", () => {
    for (const state of ["input-available", "output-available", "output-error", "output-denied"]) {
      expect(endOf(assistantWith(toolPart(state, {})))).toBe("say-not-completed");
    }
  });

  it("is closed by Stop: the empty answer goes away, and the model learns the tool may have run", () => {
    const answered = assistantWith(toolPart("approval-responded", { approved: true }));
    const [, stopped] = denyUnfinishedApprovals([user, answered], APPROVAL_STOPPED_REASON);
    expect((stopped.parts[0] as unknown as { approval: { reason: string } }).approval.reason).toBe(APPROVAL_STOPPED_REASON);
    expect(endOf(stopped, answerStopped())).toBe("remove-empty-answer");
  });
});

describe("after the server refuses an approval answer", () => {
  const answered = [user, assistantWith(toolPart("approval-responded", { approved: true, signature: "sig" }))];

  it("would resend on its own before the fix, and not after it", () => {
    // The chat's own rule: an answered approval is sent automatically.
    expect(lastAssistantMessageIsCompleteWithApprovalResponses({ messages: answered })).toBe(true);

    const fixed = denyUnfinishedApprovals(answered);
    const part = fixed[1].parts[0] as unknown as { state: string; approval: { approved: boolean; reason: string } };
    expect(part.state).toBe("output-denied");
    expect(part.approval.approved).toBe(false);
    expect(part.approval.reason).toBe(APPROVAL_NOT_RUN_REASON);
    expect(lastAssistantMessageIsCompleteWithApprovalResponses({ messages: fixed })).toBe(false);
  });

  it("keeps the history valid for the next message: the call has a result", async () => {
    const next: UIMessage = { id: "u2", role: "user", parts: [{ type: "text", text: "Never mind" }] };
    const modelMessages = await extractModelMessages({
      messages: [...denyUnfinishedApprovals(answered), next] as never,
    });
    const toolResults = modelMessages
      .filter((m) => m.role === "tool" && typeof m.content !== "string")
      .flatMap((m) =>
        (m.content as Array<{ type: string; output?: { type: string } }>).filter((p) => p.type === "tool-result"),
      );
    // The SDK turns a denied call into an error result that carries the reason.
    expect(toolResults).toHaveLength(1);
    expect(JSON.stringify(toolResults[0].output)).toContain(APPROVAL_NOT_RUN_REASON);
    expect(modelMessages.at(-1)?.role).toBe("user");
  });

  it("leaves other messages alone", () => {
    const plain = [user, assistantWith({ type: "text", text: "Hi" })];
    expect(denyUnfinishedApprovals(plain)).toBe(plain);
  });
});
