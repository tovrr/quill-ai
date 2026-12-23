"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { downloadData, type DownloadProblem } from "@/lib/account/download-data";
import { useT } from "@/components/LocaleProvider";

type DownloadState = "idle" | "busy" | DownloadProblem;

export function DownloadData() {
  const [state, setState] = useState<DownloadState>("idle");

  const download = async () => {
    setState("busy");
    setState((await downloadData()) ?? "idle");
  };

  return <DownloadDataView state={state} onDownload={() => void download()} />;
}

export function DownloadDataView({ state, onDownload }: { state: DownloadState; onDownload: () => void }) {
  const t = useT();
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-quill-muted">
        {t("Your account details and the text of your conversations, in one JSON file. Images and attached files are not included.")}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={onDownload} disabled={state === "busy"}>
        {state === "busy" ? t("Preparing…") : t("Download your data")}
      </Button>
      {(state === "limited" || state === "failed") && (
        <p role="alert" className="text-xs text-quill-text">
          {state === "limited"
            ? t("You can download your data 5 times an hour. Please try again later.")
            : t("The download failed. Please try again.")}
        </p>
      )}
    </div>
  );
}
