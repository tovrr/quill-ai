import type { ReactNode, Ref, UIEventHandler } from "react";

interface CanvasLayoutProps {
  messages: ReactNode;
  messagesRef?: Ref<HTMLDivElement>;
  onMessagesScroll?: UIEventHandler<HTMLDivElement>;
  messagesClassName?: string;
  composer: ReactNode;
  /** The open Canvas panel, or null. */
  canvas: ReactNode;
}

/**
 * Chat, composer and Canvas. The composer has a grid row that the Canvas never enters, so Send
 * stays reachable: from `lg` the Canvas is a column beside the chat, below it covers the messages only,
 * which are then hidden from the keyboard and screen readers too.
 */
export function CanvasLayout({
  messages,
  messagesRef,
  onMessagesScroll,
  messagesClassName = "",
  composer,
  canvas,
}: CanvasLayoutProps) {
  return (
    <div className="grid flex-1 min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto]">
      <div
        ref={messagesRef}
        onScroll={onMessagesScroll}
        className={`agent-messages col-start-1 row-start-1 min-h-0 min-w-0 overflow-y-auto ${canvas ? "max-lg:invisible" : ""} ${messagesClassName}`}
      >
        {messages}
      </div>
      <div data-slot="composer" className="col-start-1 row-start-2 min-w-0">
        {composer}
      </div>
      {canvas && (
        <div
          data-slot="canvas"
          className="z-30 col-start-1 row-start-1 min-h-0 min-w-0 animate-slide-up lg:col-start-2 lg:row-span-2 lg:w-[min(520px,42vw)]"
        >
          {canvas}
        </div>
      )}
    </div>
  );
}
