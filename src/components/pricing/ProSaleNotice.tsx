"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ROUTE = "/api/me/pro-notice";

/** Whether the request is kept, or null when it cannot be known or changed. */
async function readAnswer(method: "GET" | "POST" | "DELETE"): Promise<boolean | null> {
  try {
    const response = await fetch(ROUTE, { method, cache: "no-store" });
    const { on } = (response.ok ? await response.json() : {}) as { on?: boolean };
    return typeof on === "boolean" ? on : null;
  } catch {
    return null;
  }
}

/**
 * "Notify me" when Pro goes on sale, and the way back. Hidden until the server has answered.
 * `onlyIfAsked`: shown only to someone who already asked, to change their mind.
 */
export function ProSaleNotice({ email, onlyIfAsked = false, className }: { email: string; onlyIfAsked?: boolean; className?: string }) {
  const [asked, setAsked] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void readAnswer("GET").then((on) => {
      if (!cancelled) setAsked(onlyIfAsked && !on ? null : on);
    });
    return () => {
      cancelled = true;
    };
  }, [onlyIfAsked]);

  if (asked === null) return null;

  const change = async () => {
    setSaving(true);
    setFailed(false);
    const on = await readAnswer(asked ? "DELETE" : "POST");
    setSaving(false);
    if (on === null) setFailed(true);
    else setAsked(on);
  };

  return <ProSaleNoticeView email={email} asked={asked} saving={saving} failed={failed} onChange={change} className={className} />;
}

type ViewProps = { email: string; asked: boolean; saving: boolean; failed: boolean; onChange: () => void; className?: string };

export function ProSaleNoticeView({ email, asked, saving, failed, onChange, className }: ViewProps) {
  const t = useT();
  return (
    <div className={cn("flex flex-col items-start gap-2 text-sm", className)}>
      {asked && <p className="break-words">{t("Done. We will write to {email}.", { email })}</p>}
      <Button type="button" variant="outline" onClick={onChange} disabled={saving}>
        {t(asked ? "Do not notify me" : "Notify me")}
      </Button>
      {!asked && <p className="break-words text-xs text-quill-muted">{t("One email, to {email}, when Pro goes on sale.", { email })}</p>}
      <p role="alert" className="text-xs text-quill-red empty:hidden">
        {failed && t("Your request was not saved. Try again.")}
      </p>
    </div>
  );
}
