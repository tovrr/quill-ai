"use client";

import { useEffect, useRef } from "react";
import { answerPreviewReady, PREVIEW_SHELL_PATH } from "@/lib/preview-isolation";

/**
 * Runs generated HTML in an isolated iframe (see preview-isolation.ts). This iframe holds the shell,
 * a fixed document of ours; the sandboxed one that runs the HTML is inside it. Pass the HTML as `key`
 * too, so that new HTML starts in a fresh document.
 */
export function PreviewFrame({ html, title, className }: { html: string; title: string; className?: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const sendHtml = (event: MessageEvent) => answerPreviewReady(event, frameRef.current?.contentWindow, html);
    window.addEventListener("message", sendHtml);
    return () => window.removeEventListener("message", sendHtml);
  }, [html]);

  return <iframe ref={frameRef} src={PREVIEW_SHELL_PATH} className={className} title={title} />;
}
