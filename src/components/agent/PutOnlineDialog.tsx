"use client";

import { ArrowDownTrayIcon, ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VERCEL_DROP_URL } from "@/lib/export/vercel-drop";

interface PutOnlineDialogProps {
  open: boolean;
  onClose: () => void;
  /** A page needs no account at Vercel to be tried; a project does, because Vercel builds it. */
  isPage: boolean;
  onDownload: () => void;
}

/** Puts a creation online by hand: the user saves the file, then drops it at Vercel. Nirlo sends nothing there. */
export function PutOnlineDialog({ open, onClose, isPage, onDownload }: PutOnlineDialogProps) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Put your site online")}</DialogTitle>
          <DialogDescription>
            {t("Vercel, another company, hosts the site under its own terms and prices. Anyone with the address can open it.")}
          </DialogDescription>
        </DialogHeader>
        <ol className="space-y-4 py-2 text-sm text-quill-text">
          <li className="space-y-2">
            <p>{t("1. Download the file of your site.")}</p>
            <Button type="button" variant="outline" size="sm" onClick={onDownload}>
              <ArrowDownTrayIcon className="h-4 w-4" aria-hidden="true" />
              {t("Download the file")}
            </Button>
          </li>
          <li className="space-y-2">
            <p>{t("2. Open Vercel and drop the file there, as it is.")}</p>
            <Button asChild variant="outline" size="sm">
              <a href={VERCEL_DROP_URL} target="_blank" rel="noopener noreferrer">
                <ArrowTopRightOnSquareIcon className="h-4 w-4" aria-hidden="true" />
                {t("Open Vercel")}
              </a>
            </Button>
          </li>
        </ol>
        <p className="text-xs text-quill-muted">
          {isPage
            ? t("You can try without an account. To keep the site online, create one at Vercel.")
            : t("Vercel asks you to sign in or to create an account, then builds the site.")}
        </p>
      </DialogContent>
    </Dialog>
  );
}
