"use client";

import { useRef, useState, type RefObject } from "react";
import { usePathname } from "next/navigation";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  FEEDBACK_HINTS,
  FEEDBACK_KIND_LABELS,
  FEEDBACK_KINDS,
  FEEDBACK_MAX_CHARS,
  sendFeedback,
  type FeedbackKind,
  type FeedbackResult,
} from "@/lib/feedback";

export type FeedbackStep = "write" | "sending" | FeedbackResult;

const FAILURES = {
  failed: "Your message was not sent. Try again, or write to support@nirlo.app.",
  limited: "The limit for today is reached. Write to support@nirlo.app, or try again tomorrow.",
} as const;

type Focusable = Pick<HTMLElement, "focus" | "isConnected">;

/** Gives the focus back to what opened the window, or to `fallback` when that is gone, as an item of a closed menu is. */
export function restoreFocus(opener: Focusable | null, fallback?: Focusable | null) {
  (opener?.isConnected ? opener : fallback)?.focus();
}

/** One window to report a bug, give feedback or ask for a feature. For signed-in users. */
export function FeedbackDialog({
  onClose,
  menuButtonRef,
}: {
  onClose: () => void;
  /** The button of the menu that holds the entry, when it is in one. */
  menuButtonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const t = useT();
  const pathname = usePathname();
  const [kind, setKind] = useState<FeedbackKind>("bug");
  const [message, setMessage] = useState("");
  const [step, setStep] = useState<FeedbackStep>("write");
  // The window has no Radix trigger to give the focus back to: remember what had it.
  const openerRef = useRef<HTMLElement | null>(null);

  const send = async () => {
    setStep("sending");
    setStep(await sendFeedback(kind, message.trim(), pathname));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto"
        onOpenAutoFocus={() => {
          openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus(openerRef.current, menuButtonRef?.current);
        }}
        // A touch beside the window must not lose a text already written.
        onInteractOutside={(event) => { if (message.trim() && step !== "sent") event.preventDefault(); }}
      >
        <DialogHeader className="pr-6">
          <DialogTitle>{t("Bug, feedback or idea")}</DialogTitle>
          <DialogDescription>
            {step === "sent"
              ? t("Thank you. Your message was sent.")
              : t("We receive your message, your email address, your account ID, the page you are on and your browser version. Do not write any password or key.")}
          </DialogDescription>
        </DialogHeader>
        <FeedbackForm
          step={step}
          kind={kind}
          message={message}
          onKind={setKind}
          onMessage={setMessage}
          onSend={() => void send()}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

/** What the window shows under its title, for each step. */
export function FeedbackForm({
  step,
  kind,
  message,
  onKind,
  onMessage,
  onSend,
  onClose,
}: {
  step: FeedbackStep;
  kind: FeedbackKind;
  message: string;
  onKind: (kind: FeedbackKind) => void;
  onMessage: (message: string) => void;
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
      <div role="group" aria-label={t("Kind of message")} className="mt-4 flex flex-col gap-2">
        {FEEDBACK_KINDS.map((id) => (
          <Button
            key={id}
            type="button"
            variant="outline"
            aria-pressed={kind === id}
            disabled={sending}
            onClick={() => onKind(id)}
            className={`h-11 w-full justify-start font-normal ${kind === id ? "border-quill-accent" : ""}`}
          >
            {t(FEEDBACK_KIND_LABELS[id])}
          </Button>
        ))}
      </div>
      <Textarea
        aria-label={t("Your message")}
        placeholder={t(FEEDBACK_HINTS[kind])}
        value={message}
        maxLength={FEEDBACK_MAX_CHARS}
        rows={5}
        disabled={sending}
        onChange={(event) => onMessage(event.target.value)}
        className="mt-3"
      />
      {message.length >= FEEDBACK_MAX_CHARS && (
        <p role="status" className="mt-2 text-xs text-quill-muted">
          {t("{max} characters at most. What goes past is not kept.", { max: FEEDBACK_MAX_CHARS })}
        </p>
      )}
      {(step === "failed" || step === "limited") && (
        <p role="alert" className="mt-3 text-sm text-quill-accent-2">
          {t(FAILURES[step])}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={sending} className="h-11">
          {t("Cancel")}
        </Button>
        <Button type="button" onClick={onSend} disabled={!message.trim() || sending || step === "limited"} className="h-11">
          {t("Send")}
        </Button>
      </div>
    </>
  );
}
