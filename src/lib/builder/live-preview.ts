import { CLOSED_CANVAS_SECONDS, PREVIEW_LIFETIME_SECONDS } from "@/lib/builder/auto-run";

/** The Live Preview of a Next.js project, as the Canvas shows it. */
export type LivePreview =
  | { status: "idle" }
  | { status: "booting" }
  | { status: "ready"; url: string }
  /** `content` is the creation that was started: its error says nothing about another version. */
  | { status: "error"; error: string; codeError?: string; content: string };

const IDLE: LivePreview = { status: "idle" };

/**
 * What to show beside `content`: the error of another version is left out, even when it arrives
 * late. An error is hidden while an answer is written, and shown again when no new version came.
 */
export function livePreviewFor(last: LivePreview, content: string, isWorking = false): LivePreview {
  return last.status === "error" && (isWorking || last.content !== content) ? IDLE : last;
}

/** What the page shows now. */
export interface LivePreviewView {
  content: string;
  chatId?: string;
  /** The files of the open creation, when it is a Next.js project. */
  files: Record<string, string> | null;
  isCanvasOpen: boolean;
  /** An answer is being written, or an image made. */
  isWorking: boolean;
  /** The creation was just written, for an account that has automatic starts. */
  canAutoRun: boolean;
  /** Sends an error to the builder. Absent when Nirlo has repaired enough. */
  repair?: (error: string) => void;
}

/**
 * The starts of the Live Preview. Kept by the page, not by the Canvas: closing the Canvas must
 * neither forget that a creation was started nor let an old start send a repair.
 */
export function createLivePreviews(now: () => number = Date.now) {
  let state: LivePreview = IDLE;
  let view: LivePreviewView | null = null;
  let current = 0;
  let autoStarted: string | null = null;
  /** What the state above is about. The machine lives from `at` on. */
  let started = { content: "", at: 0, isAuto: false };
  /** The request in progress, its answer awaited or not: the server refuses a second one meanwhile. */
  let request: Promise<unknown> | null = null;
  const listeners = new Set<() => void>();
  /** The machine of the preview on screen. */
  let machine: { sbxId?: string; chatId?: string; endsAt: number } | null = null;
  let closedTimer: ReturnType<typeof setTimeout> | undefined;

  /** Only this machine is stopped, so a preview open in another tab stays. */
  const stopMachine = (sbxId?: string, chatId?: string) => {
    if (!sbxId || !chatId) return;
    // keepalive: the request goes on when the page is closed.
    void fetch("/api/sandbox/preview", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sbxId, chatId }),
      keepalive: true,
    }).catch(() => {});
  };

  const set = (next: LivePreview) => {
    if (next === state) return;
    // Nothing leads back to a preview that left the screen.
    if (state.status === "ready" && machine) {
      if (now() < machine.endsAt) stopMachine(machine.sbxId, machine.chatId);
      machine = null;
    }
    state = next;
    for (const listener of listeners) listener();
  };

  /** The answer of the start that is running is ignored from now on. */
  const drop = () => {
    current += 1;
    if (state.status === "booting") set(IDLE);
  };
  /** The page is closed, reloaded or left: it comes back without its preview. */
  const close = () => {
    clearTimeout(closedTimer);
    if (state.status === "ready") set(IDLE);
    drop();
  };
  const stopIfStillClosed = () => {
    clearTimeout(closedTimer);
    closedTimer = setTimeout(() => {
      if (state.status === "ready") set(IDLE);
    }, CLOSED_CANVAS_SECONDS * 1000);
  };
  /** Something else was asked. A start that the user asked for goes on, and shows its result. */
  const stop = () => {
    if (started.isAuto) drop();
  };

  const run = async (isAuto: boolean) => {
    if (!view?.files) return;
    const { content, files, chatId } = view;
    const start = ++current;
    const isOutdated = () => start !== current;
    started = { content, at: now(), isAuto };
    set({ status: "booting" });
    try {
      if (request) {
        await request;
        if (isOutdated()) return;
        started.at = now();
      }
      const sent = fetch("/api/sandbox/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ artifactType: "nextjs-bundle", files, chatId, ...(isAuto ? { auto: true } : {}) }),
      });
      const settled = sent.catch(() => {}).then(() => {
        if (request === settled) request = null;
      });
      request = settled;
      const response = await sent;
      const data = (await response.json().catch(() => null)) as {
        sbxId?: string;
        previewUrl?: string;
        error?: string;
        codeError?: string;
      } | null;
      if (isOutdated()) {
        if (response.ok) stopMachine(data?.sbxId, chatId);
        return;
      }
      if (response.ok && data?.previewUrl) {
        machine = { sbxId: data.sbxId, chatId, endsAt: started.at + PREVIEW_LIFETIME_SECONDS * 1000 };
        set({ status: "ready", url: data.previewUrl });
        if (!view.isCanvasOpen) stopIfStillClosed();
        return;
      }
      // No one asked for this start: without an error of the code, the files stay on screen.
      if (isAuto && !data?.codeError) {
        set(IDLE);
        return;
      }
      // Kept during a repair: it is shown again if the repair brings no new version.
      set({ status: "error", error: data?.error ?? "Preview sandbox failed.", codeError: data?.codeError, content });
      if (isAuto && data?.codeError && view.isCanvasOpen && view.canAutoRun) view.repair?.(data.codeError);
    } catch (error) {
      if (isOutdated()) return;
      set(
        isAuto
          ? IDLE
          : { status: "error", error: error instanceof Error ? error.message : "Preview sandbox request failed.", content },
      );
    }
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => state,
    stop,
    close,
    dismiss: () => set(IDLE),
    /** The user opens a creation or a version: a preview of another one is not shown beside it. */
    open: (content: string) => {
      if (started.content === content) return;
      if (state.status === "ready") set(IDLE);
      drop();
    },
    /** The button. */
    start: () => (state.status === "booting" ? undefined : run(false)),
    /** Called after each render of the page. */
    update: (next: LivePreviewView) => {
      const last = view;
      view = next;
      // The creation is replaced or being changed. The end of an answer alone changes nothing.
      if (last && (last.content !== next.content || (next.isWorking && !last.isWorking))) stop();
      // The Canvas opens on what still runs, and only for this creation.
      if (last?.isCanvasOpen !== next.isCanvasOpen) {
        if (started.content !== next.content) drop();
        const isOver = started.content !== next.content || now() - started.at >= PREVIEW_LIFETIME_SECONDS * 1000;
        if (isOver && state.status === "ready") set(IDLE);
        clearTimeout(closedTimer);
        if (!next.isCanvasOpen && state.status === "ready") stopIfStillClosed();
      }
      if (!next.isCanvasOpen || !next.canAutoRun || !next.files || autoStarted === next.content) return;
      autoStarted = next.content;
      void run(true);
    },
  };
}

export type LivePreviews = ReturnType<typeof createLivePreviews>;
