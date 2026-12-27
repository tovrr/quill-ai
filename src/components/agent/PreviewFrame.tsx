"use client";

import { useEffect, useRef } from "react";
import { embedPageImages } from "@/lib/builder/page-images-client";
import { embedTailwind } from "@/lib/builder/page-tailwind-client";
import { readPreviewError } from "@/lib/builder/preview-error";
import { answerPreviewReady, PREVIEW_ERROR_MESSAGE, PREVIEW_SHELL_PATH } from "@/lib/preview-isolation";

/**
 * Runs generated HTML in an isolated iframe (see preview-isolation.ts). This iframe holds the shell,
 * a fixed document of ours; the sandboxed one that runs the HTML is inside it. Pass the HTML as `key`
 * too, so that new HTML starts in a fresh document.
 */
export function PreviewFrame({
  html,
  title,
  className,
  chatId,
  onError,
}: {
  html: string;
  title: string;
  className?: string;
  /** The conversation whose images the page may show. */
  chatId?: string | null;
  /** The page had an error when it ran. The text comes from the page: never trust it. */
  onError?: (error: string) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let closed = false;
    const page = embedTailwind(html).then((styled) => embedPageImages(styled, chatId));
    const sendHtml = async (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const ready = await page;
      if (!closed) answerPreviewReady(event, frameRef.current?.contentWindow, ready);
    };
    window.addEventListener("message", sendHtml);
    return () => {
      closed = true;
      window.removeEventListener("message", sendHtml);
    };
  }, [html, chatId]);

  useEffect(() => {
    if (!onError) return;
    const readError = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow || event.data?.type !== PREVIEW_ERROR_MESSAGE) return;
      const error = readPreviewError(event.data.error);
      if (error) onError(error);
    };
    window.addEventListener("message", readError);
    return () => window.removeEventListener("message", readError);
  }, [onError]);

  return <iframe ref={frameRef} src={PREVIEW_SHELL_PATH} className={className} title={title} />;
}
