import type { UIMessageChunk } from "ai";

/** A sign of life for the page and the network: it is never part of the answer, nor saved. */
export const KEEP_ALIVE_CHUNK = { type: "data-keep-alive", data: null, transient: true } as const satisfies UIMessageChunk;
export const KEEP_ALIVE_MS = 15_000;

/** The builder writes nothing until its creation is ready, which can take minutes. */
export function withKeepAlive(stream: ReadableStream<UIMessageChunk>, everyMs = KEEP_ALIVE_MS): ReadableStream<UIMessageChunk> {
  let timer: ReturnType<typeof setInterval> | undefined;
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      start(controller) {
        timer = setInterval(() => {
          try {
            controller.enqueue(KEEP_ALIVE_CHUNK);
          } catch {
            // The stream failed or its reader left.
            clearInterval(timer);
          }
        }, everyMs);
      },
      flush() {
        clearInterval(timer);
      },
    }),
  );
}
