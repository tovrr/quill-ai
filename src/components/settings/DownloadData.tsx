"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function DownloadData() {
  const [state, setState] = useState<"idle" | "busy" | "limited" | "failed">("idle");

  const download = async () => {
    setState("busy");
    try {
      const response = await fetch("/api/me/export", { cache: "no-store" });
      if (!response.ok) {
        setState(response.status === 429 ? "limited" : "failed");
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `nirlo-data-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState("idle");
    } catch {
      setState("failed");
    }
  };

  return (
    <div className="space-y-1.5">
      <p className="text-xs text-quill-muted">
        Your account details and the text of your conversations, in one JSON file. Images and attached files are not
        included.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => void download()} disabled={state === "busy"}>
        {state === "busy" ? "Preparing…" : "Download your data"}
      </Button>
      {(state === "limited" || state === "failed") && (
        <p role="alert" className="text-xs text-quill-text">
          {state === "limited"
            ? "You can download your data 5 times an hour. Please try again later."
            : "The download failed. Please try again."}
        </p>
      )}
    </div>
  );
}
