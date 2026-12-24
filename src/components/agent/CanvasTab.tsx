"use client";

import { useEffect, useState } from "react";
import { PreviewFrame } from "@/components/agent/PreviewFrame";
import { useT } from "@/components/LocaleProvider";
import { CANVAS_TAB_READY, readCanvasTabPage, type CanvasTabPage } from "@/lib/builder/canvas-tab";

const ANSWER_TIMEOUT_MS = 3000;

/** Shows the generated page that the Canvas, in the tab that opened this one, sends. */
export function CanvasTab() {
  const t = useT();
  const [page, setPage] = useState<CanvasTabPage | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      const received = readCanvasTabPage(event, window.opener, window.location.origin);
      if (!received) return;
      setPage(received);
    };
    window.addEventListener("message", receive);
    (window.opener as Window | null)?.postMessage({ type: CANVAS_TAB_READY }, window.location.origin);
    // No answer: the address was opened by hand, or the Canvas's tab is closed.
    const timer = window.setTimeout(() => setUnavailable(true), ANSWER_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
  }, []);

  if (page) {
    return (
      <PreviewFrame
        html={page.html}
        chatId={page.chatId}
        title={t("Page preview")}
        className="fixed inset-0 h-full w-full border-0 bg-white"
      />
    );
  }
  return (
    <main className="flex h-dvh items-center justify-center px-6 text-sm text-quill-muted">
      {unavailable && t("Preview unavailable.")}
    </main>
  );
}
