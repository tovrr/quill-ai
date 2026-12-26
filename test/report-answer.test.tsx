import type { UIMessage } from "ai";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { ReportForm, type ReportStep } from "@/components/agent/ReportAnswer";
import { LocaleProvider } from "@/components/LocaleProvider";
import { REPORT_REASON_LABELS, REPORT_REASONS, type ReportReason } from "@/lib/chat/answer-report";
import { FR } from "@/lib/i18n/fr";

const message = (role: "user" | "assistant") => ({ id: "m1", role, parts: [{ type: "text", text: "Hello." }] }) as UIMessage;
const inFrench = (node: React.ReactNode) => renderToStaticMarkup(<LocaleProvider messages={FR}>{node}</LocaleProvider>);
const form = (step: ReportStep, reason: ReportReason | null = null) =>
  renderToStaticMarkup(<ReportForm step={step} reason={reason} onReason={vi.fn()} onSend={vi.fn()} onClose={vi.fn()} />);
const sendButton = (html: string) => /<button[^>]*>Send report<\/button>/.exec(html)?.[0] ?? "";

describe("reporting an answer (Google Play)", () => {
  it("is offered on an answer that can be reported, never on the user's message", () => {
    const send = async () => true;
    expect(renderToStaticMarkup(<RealMessageBubble message={message("assistant")} onReport={send} />)).toContain("Report this answer");
    expect(renderToStaticMarkup(<RealMessageBubble message={message("user")} onReport={send} />)).not.toContain("Report this answer");
    expect(renderToStaticMarkup(<RealMessageBubble message={message("assistant")} onReport={send} isStreaming />)).not.toContain("Report this answer");
  });

  it("shows no button while nothing receives the reports", () => {
    expect(renderToStaticMarkup(<RealMessageBubble message={message("assistant")} />)).not.toContain("Report this answer");
  });

  it("offers every reason, in French too, and needs one", () => {
    const html = form("choose");
    for (const reason of REPORT_REASONS) expect(html).toContain(REPORT_REASON_LABELS[reason]);
    expect(sendButton(html)).toContain("disabled");
    expect(sendButton(form("choose", "sexual"))).not.toContain("disabled=");
    const french = inFrench(<ReportForm step="choose" reason={null} onReason={vi.fn()} onSend={vi.fn()} onClose={vi.fn()} />);
    for (const reason of REPORT_REASONS) expect(french).toContain(FR[REPORT_REASON_LABELS[reason]]);
  });

  it("keeps the choice after a failure and says so; only a saved report ends the form", () => {
    const failed = form("failed", "other");
    expect(failed).toContain("Your report was not sent. Please try again.");
    expect(failed).toContain('aria-checked="true"');
    expect(sendButton(failed)).not.toContain("disabled=");
    expect(form("sent", "other")).not.toContain("Send report");
    expect(sendButton(form("sending", "other"))).toContain("disabled");
  });
});
