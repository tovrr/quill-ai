import { parseBuilderArtifact, type BuilderArtifactType } from "@/lib/builder/artifacts";

export type SharedMessage =
  | { role: "user" | "assistant"; kind: "text"; text: string }
  | { role: "assistant"; kind: "artifact"; type: BuilderArtifactType; title: string | null };

/**
 * Images stay with the owner: the ones made in the chat are served to their owner only, and an
 * image from another site would tell that site who opens the shared page.
 */
function withoutImages(text: string): string {
  return text.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, caption: string) =>
    caption.trim() ? `[Image not shared: ${caption.trim()}]` : "[Image not shared]",
  );
}

/** The form of a message sent to a reader of a shared chat. A created page or app is only named. */
export function toSharedMessage(role: "user" | "assistant", content: string): SharedMessage {
  if (role === "assistant") {
    const artifact = parseBuilderArtifact(content);
    if (artifact) return { role, kind: "artifact", type: artifact.type, title: artifact.title?.trim() || null };
  }
  return { role, kind: "text", text: withoutImages(content) };
}
