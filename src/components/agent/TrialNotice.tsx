"use client";

import { useState } from "react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { WebsiteOnly } from "@/components/AndroidApp";
import { LONG_DATE, useLocalDateTime } from "@/components/LocalDateTime";
import { useT } from "@/components/LocaleProvider";
import { ProSaleNotice } from "@/components/pricing/ProSaleNotice";
import { Button } from "@/components/ui/button";
import { TRIAL_PRO_USED_TEXT, type TrialNoticeFacts } from "@/lib/chat/trial-notice";
import { PRO_SALES_OPEN } from "@/lib/stripe/types";
import { cn } from "@/lib/utils";

/** One key per message and account: closing the first message does not hide the one after the end. */
const closedKey = ({ kind, userId }: TrialNoticeFacts) => `nirlo_trial_notice_closed:${kind}:${userId}`;

function wasClosed(notice: TrialNoticeFacts): boolean {
  try {
    return localStorage.getItem(closedKey(notice)) !== null;
  } catch {
    return false;
  }
}

/** The end of the free trial or of its Pro budget, or why there is no trial, said in the chat. Closed for good in this browser. */
export function TrialNotice({ className, ...notice }: TrialNoticeFacts & { className?: string }) {
  const t = useT();
  const localDate = useLocalDateTime();
  const [closed, setClosed] = useState(() => wasClosed(notice));
  if (closed) return null;

  const close = () => {
    setClosed(true);
    try {
      localStorage.setItem(closedKey(notice), "1");
    } catch {
      // Without storage the message comes back at the next visit.
    }
  };

  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-3 rounded-xl border border-quill-border bg-quill-surface py-3 pl-4 pr-2 text-sm text-quill-text",
        className,
      )}
    >
      <div className="min-w-0 flex-1 break-words">
        {notice.kind === "pro-used" ? (
          t(TRIAL_PRO_USED_TEXT)
        ) : notice.kind === "ending" && notice.endsAt ? (
          t("Your Pro trial ends on {date}. Your account then moves to the Free plan. Your chats and creations stay.", {
            date: localDate(notice.endsAt, LONG_DATE),
          })
        ) : (
          <>
            {notice.kind === "used"
              ? t("This address has already had its free Pro trial. You are on the Free plan.")
              : t("Your Pro trial has ended. You are on the Free plan. If you used Claude Code with Nirlo, it now follows its own permissions.")}
            {!PRO_SALES_OPEN && (
              <WebsiteOnly>
                {" "}
                {t("Pro is not on sale yet.")}
                <ProSaleNotice email={notice.email} className="mt-3" />
              </WebsiteOnly>
            )}
          </>
        )}
      </div>
      <Button type="button" variant="ghost" size="icon" onClick={close} aria-label={t("Close")} className="-my-2 shrink-0 text-quill-muted">
        <XMarkIcon className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}
