"use client";

import {
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  type UIEventHandler,
} from "react";
import { ArrowDownIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { CANVAS_WIDTH, useCanvasWidth } from "@/lib/ui-layout";
import { useT } from "@/components/LocaleProvider";

interface CanvasLayoutProps {
  messages: ReactNode;
  messagesRef?: Ref<HTMLDivElement>;
  onMessagesScroll?: UIEventHandler<HTMLDivElement>;
  messagesClassName?: string;
  composer: ReactNode;
  /**
   * Set while the chat is empty: the composer then sits in the middle from `md`, with this below it.
   * Phones keep the composer at the bottom, with this above it.
   */
  home?: ReactNode;
  /** The open Canvas panel, or null. */
  canvas: ReactNode;
  /** The Canvas takes the whole width above the composer, as it always does below `lg`. */
  canvasExpanded?: boolean;
  /** Set while the reader is away from the last message: shows the button that goes back to it. */
  onJumpToLatest?: () => void;
}

/**
 * Chat, composer and Canvas. The composer has a grid row that the Canvas never enters, so Send
 * stays reachable: from `lg` the Canvas is a column beside the chat, below it covers the messages only,
 * which are then hidden from the keyboard and screen readers too. The bar between the two columns
 * resizes them, with the mouse or the arrow keys. Expanded, the Canvas keeps the narrow layout at any width.
 */
export function CanvasLayout({
  messages,
  messagesRef,
  onMessagesScroll,
  messagesClassName = "",
  composer,
  home,
  canvas,
  canvasExpanded = false,
  onJumpToLatest,
}: CanvasLayoutProps) {
  const t = useT();
  const gridRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useCanvasWidth();

  const beside = Boolean(canvas) && !canvasExpanded;
  const coveredClass = !canvas ? "" : canvasExpanded ? "invisible" : "max-lg:invisible";

  const handleDrag = (event: PointerEvent<HTMLDivElement>) => {
    const grid = gridRef.current;
    if (!grid || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { right, width } = grid.getBoundingClientRect();
    if (width > 0) setCanvasWidth(((right - event.clientX) / width) * 100);
  };

  const handleResizeKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const change = event.key === "ArrowLeft" ? CANVAS_WIDTH.step : event.key === "ArrowRight" ? -CANVAS_WIDTH.step : 0;
    if (change === 0) return;
    event.preventDefault();
    setCanvasWidth(canvasWidth + change);
  };

  return (
    <div
      ref={gridRef}
      style={{ "--canvas-width": `${canvasWidth}%` } as CSSProperties}
      className={`grid flex-1 min-h-0 grid-cols-[minmax(0,1fr)] ${
        home
          ? "grid-rows-[minmax(0,1fr)_auto_auto] md:grid-rows-[minmax(0,1fr)_auto_minmax(0,1fr)]"
          : "grid-rows-[minmax(0,1fr)_auto]"
      } ${beside ? "lg:grid-cols-[minmax(0,1fr)_var(--canvas-width)]" : ""}`}
    >
      <div
        ref={messagesRef}
        onScroll={onMessagesScroll}
        className={`agent-messages col-start-1 row-start-1 min-h-0 min-w-0 overflow-y-auto overscroll-none ${coveredClass} ${messagesClassName}`}
      >
        {messages}
      </div>
      <div
        data-slot="composer"
        className={`relative col-start-1 min-w-0 ${home ? "row-start-3 md:row-start-2" : "row-start-2"}`}
      >
        {onJumpToLatest && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("Jump to latest")}
            title={t("Jump to latest")}
            onClick={onJumpToLatest}
            className={`absolute -top-12 left-1/2 z-10 size-10 -translate-x-1/2 rounded-full border-quill-border bg-quill-surface text-quill-text shadow-md hover:bg-quill-surface-2 ${coveredClass}`}
          >
            <ArrowDownIcon className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
        {composer}
      </div>
      {home && (
        <div data-slot="home" className="relative col-start-1 row-start-2 min-h-0 min-w-0 overflow-y-auto md:row-start-3">
          {home}
        </div>
      )}
      {canvas && (
        <div
          data-slot="canvas"
          className={`relative z-30 col-start-1 row-start-1 min-h-0 min-w-0 animate-slide-up ${beside ? "lg:col-start-2 lg:row-span-2" : ""}`}
        >
          {beside && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("Resize canvas")}
              aria-valuemin={CANVAS_WIDTH.min}
              aria-valuemax={CANVAS_WIDTH.max}
              aria-valuenow={canvasWidth}
              tabIndex={0}
              onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
              onPointerMove={handleDrag}
              onKeyDown={handleResizeKey}
              className="group absolute inset-y-0 -left-1.5 z-10 hidden w-3 cursor-col-resize touch-none items-center justify-center outline-none lg:flex"
            >
              <span className="h-12 w-1 rounded-full bg-quill-border-2 transition-colors group-hover:bg-quill-muted group-focus-visible:bg-quill-text" />
            </div>
          )}
          {canvas}
        </div>
      )}
    </div>
  );
}
