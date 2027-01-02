"use client";

import { useId, useState } from "react";
import { BuildingStorefrontIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { COMPANY_NAME_MAX_LENGTH, COMPANY_NAME_TEXT } from "@/lib/chat/company-name";
import { useT } from "@/components/LocaleProvider";

type CompanyNameCardProps = {
  /** The request that waits for the name. */
  request: string;
  /** What the user typed in the message box, to confirm here. */
  initialName?: string;
  onName: (name: string) => void;
  onSkip: () => void;
  /** Closes the card without sending anything. */
  onCancel: () => void;
};

/** Asks for the name of the business before its site is created. One question, which can be skipped or cancelled. */
export function CompanyNameCard({ request, initialName = "", onName, onSkip, onCancel }: CompanyNameCardProps) {
  const t = useT();
  const id = useId();
  const [name, setName] = useState(initialName);
  return (
    <form
      aria-labelledby={`${id}-title`}
      className="mx-auto w-full max-w-[52rem] rounded-2xl border border-quill-border bg-quill-surface px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) onName(name);
      }}
    >
      <div className="flex items-start gap-3">
        <BuildingStorefrontIcon className="mt-0.5 h-5 w-5 shrink-0 text-quill-accent" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <label id={`${id}-title`} htmlFor={`${id}-name`} className="text-sm font-medium text-quill-text">
            {t(COMPANY_NAME_TEXT.title)}
          </label>
          <p className="mt-1 line-clamp-2 break-words text-xs text-quill-muted">“{request}”</p>
          <Input
            id={`${id}-name`}
            className="mt-2 min-h-11 pointer-fine:min-h-10"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={COMPANY_NAME_MAX_LENGTH}
            autoComplete="organization"
            autoFocus
            aria-describedby={`${id}-hint`}
          />
          <p id={`${id}-hint`} className="mt-1.5 text-xs text-quill-muted">
            {t(COMPANY_NAME_TEXT.hint)}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" size="sm" className="min-h-11 pointer-fine:min-h-8" disabled={!name.trim()}>
              {t(COMPANY_NAME_TEXT.create)}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="min-h-11 pointer-fine:min-h-8" onClick={onSkip}>
              {t(COMPANY_NAME_TEXT.skip)}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="min-h-11 pointer-fine:min-h-8" onClick={onCancel}>
              {t(COMPANY_NAME_TEXT.cancel)}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
