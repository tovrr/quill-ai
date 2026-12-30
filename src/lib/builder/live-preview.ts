/** The Live Preview of a Next.js project, as the Canvas shows it. */
export type LivePreview =
  | { status: "idle" }
  | { status: "booting" }
  | { status: "ready"; url: string }
  /** `content` is the creation that was started: its error says nothing about another version. */
  | { status: "error"; error: string; codeError?: string; content: string };

/** What to show beside `content`: the error of another version is left out, even when it arrives late. */
export function livePreviewFor(last: LivePreview, content: string): LivePreview {
  return last.status === "error" && last.content !== content ? { status: "idle" } : last;
}
