"use client";

import { useEffect, useRef } from "react";
import {
  PREVIEW_FRAME_PATH,
  PREVIEW_HTML_MESSAGE,
  PREVIEW_READY_MESSAGE,
  PREVIEW_SANDBOX,
} from "@/lib/preview-isolation";

/**
 * Runs generated HTML in an isolated iframe (see preview-isolation.ts). Pass the HTML as `key`
 * too, so that new HTML starts in a fresh document.
 */
export function PreviewFrame({ html, title, className }: { html: string; title: string; className?: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const sendHtml = (event: MessageEvent) => {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame) return;
      if ((event.data as { type?: unknown } | null)?.type !== PREVIEW_READY_MESSAGE) return;
      // The frame has an opaque origin, so no target origin can be named. It only gets its own HTML.
      frame.postMessage({ type: PREVIEW_HTML_MESSAGE, html }, "*");
    };
    window.addEventListener("message", sendHtml);
    return () => window.removeEventListener("message", sendHtml);
  }, [html]);

  return <iframe ref={frameRef} src={PREVIEW_FRAME_PATH} sandbox={PREVIEW_SANDBOX} className={className} title={title} />;
}
