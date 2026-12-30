"use client";

import { useRef, useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { REPORT_REASON_LABELS, REPORT_REASONS, type ReportReason, type ReportResult, type ReportWait } from "@/lib/chat/answer-report";

export type ReportStep = "choose" | "sending" | "sent" | "failed" | ReportWait;

const FAILURES = {
  failed: "Your report was not sent. Please try again.",
  later: "Too many requests. Please try again later.",
  tomorrow: "Try again tomorrow.",
} as const;

/** Sends the report, then shows what happened. A window that was wrong about the account says so before a retry. */
export async function submitReport(
  send: () => Promise<ReportResult>,
  show: { step: (step: ReportStep) => void; signedIn: (signedIn: boolean) => void },
) {
  show.step("sending");
  const result = await send().catch((): ReportResult => ({ sent: false }));
  if (result.signedIn !== undefined) show.signedIn(result.signedIn);
  show.step(result.sent ? "sent" : (result.wait ?? "failed"));
}

export function ReportAnswerDialog({
  signedIn: signedInAtLoad,
  onSend,
  onClose,
}: {
  signedIn: boolean;
  onSend: (reason: ReportReason, signedIn: boolean) => Promise<ReportResult>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [step, setStep] = useState<ReportStep>("choose");

  const [signedIn, setSignedIn] = useState(signedInAtLoad);
  // The window has no Radix trigger to give the focus back to: remember what had it.
  const openerRef = useRef<Element | null>(null);

  const send = async () => {
    if (reason) await submitReport(() => onSend(reason, signedIn), { step: setStep, signedIn: setSignedIn });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="w-[calc(100%-2rem)] max-w-md"
        onOpenAutoFocus={() => { openerRef.current = document.activeElement; }}
        onCloseAutoFocus={() => { if (openerRef.current instanceof HTMLElement) openerRef.current.focus(); }}
      >
        <DialogHeader className="pr-6">
          <ReportHeading step={step} signedIn={signedIn} />
        </DialogHeader>
        <ReportForm step={step} reason={reason} onReason={setReason} onSend={() => void send()} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/** Says what is sent: a report made without an account holds no account id. */
export function reportQuestion(signedIn: boolean) {
  return signedIn
    ? "What is wrong? We receive this answer, your choice and your account ID, not the rest of the chat."
    : "What is wrong? We receive this answer and your choice, not the rest of the chat.";
}

function ReportHeading({ step, signedIn }: { step: ReportStep; signedIn: boolean }) {
  const t = useT();
  return (
    <>
      <DialogTitle>{t("Report this answer")}</DialogTitle>
      <DialogDescription>
        {step === "sent" ? t("Thank you. Your report was sent.") : t(reportQuestion(signedIn))}
      </DialogDescription>
    </>
  );
}

/** What the window shows under its title, for each step. */
export function ReportForm({
  step,
  reason,
  onReason,
  onSend,
  onClose,
}: {
  step: ReportStep;
  reason: ReportReason | null;
  onReason: (reason: ReportReason) => void;
  onSend: () => void;
  onClose: () => void;
}) {
  const t = useT();
  if (step === "sent") {
    return (
      <div className="mt-5 flex justify-end">
        <Button type="button" onClick={onClose} className="h-11">
          {t("Close")}
        </Button>
      </div>
    );
  }
  const sending = step === "sending";
  const waiting = step === "later" || step === "tomorrow";
  return (
    <>
      <div role="group" aria-label={t("Report this answer")} className="mt-4 space-y-2">
        {REPORT_REASONS.map((id) => (
          <Button
            key={id}
            type="button"
            variant="outline"
            aria-pressed={reason === id}
            disabled={sending}
            onClick={() => onReason(id)}
            className={`h-11 w-full justify-start font-normal ${reason === id ? "border-quill-accent" : ""}`}
          >
            {t(REPORT_REASON_LABELS[id])}
          </Button>
        ))}
      </div>
      {(step === "failed" || waiting) && (
        <p role="alert" className="mt-3 text-sm text-quill-accent-2">
          {t(FAILURES[step])}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={sending} className="h-11">
          {t("Cancel")}
        </Button>
        <Button type="button" onClick={onSend} disabled={!reason || sending || waiting} className="h-11">
          {t("Send report")}
        </Button>
      </div>
    </>
  );
}
