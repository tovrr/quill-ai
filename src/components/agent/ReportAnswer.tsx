"use client";

import { useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { REPORT_REASON_LABELS, REPORT_REASONS, type ReportReason } from "@/lib/chat/answer-report";

export type ReportStep = "choose" | "sending" | "sent" | "failed";

export function ReportAnswerDialog({
  signedIn,
  onSend,
  onClose,
}: {
  signedIn: boolean;
  onSend: (reason: ReportReason) => Promise<boolean>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [step, setStep] = useState<ReportStep>("choose");

  const send = async () => {
    if (!reason) return;
    setStep("sending");
    setStep((await onSend(reason).catch(() => false)) ? "sent" : "failed");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md">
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
  return (
    <>
      <div role="radiogroup" aria-label={t("Report this answer")} className="mt-4 space-y-2">
        {REPORT_REASONS.map((id) => (
          <Button
            key={id}
            type="button"
            variant="outline"
            role="radio"
            aria-checked={reason === id}
            disabled={sending}
            onClick={() => onReason(id)}
            className={`h-11 w-full justify-start font-normal ${reason === id ? "border-quill-accent" : ""}`}
          >
            {t(REPORT_REASON_LABELS[id])}
          </Button>
        ))}
      </div>
      {step === "failed" && (
        <p role="alert" className="mt-3 text-sm text-quill-accent-2">
          {t("Your report was not sent. Please try again.")}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={sending} className="h-11">
          {t("Cancel")}
        </Button>
        <Button type="button" onClick={onSend} disabled={!reason || sending} className="h-11">
          {t("Send report")}
        </Button>
      </div>
    </>
  );
}
