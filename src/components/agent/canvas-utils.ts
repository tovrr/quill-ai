import { parseBuilderArtifact, type BuilderArtifactType } from "@/lib/builder/artifacts";
import { documentFile, pageFile, projectText, type CanvasFile } from "@/lib/builder/canvas-files";
import { isCreationUnfinished, isPageUnfinished } from "@/lib/builder/creation-stream";

function extractHTML(content: string): string {
  const trimmed = content.trim();

  const fullFenceMatch = trimmed.match(/^```(?:html)?\n([\s\S]*?)```\s*$/i);
  if (fullFenceMatch) return fullFenceMatch[1].trim();

  const htmlFenceMatch = trimmed.match(/```html\n([\s\S]*?)```/i);
  if (htmlFenceMatch) return htmlFenceMatch[1].trim();

  const htmlDocumentMatch = trimmed.match(/<!doctype html[\s\S]*?<\/html>/i);
  if (htmlDocumentMatch) return htmlDocumentMatch[0].trim();

  const htmlBlockMatch = trimmed.match(/<html[\s\S]*?<\/html>/i);
  if (htmlBlockMatch) return htmlBlockMatch[0].trim();

  return trimmed;
}

export function isHTMLContent(content: string): boolean {
  const src = extractHTML(content).toLowerCase();
  return (
    src.startsWith("<!doctype html") ||
    src.startsWith("<html") ||
    (src.includes("<html") && src.includes("</html>"))
  );
}

export function isCanvasRenderableContent(content: string): boolean {
  if (!content.trim()) return false;
  const artifact = parseBuilderArtifact(content);
  if (artifact) return true;
  return isHTMLContent(content);
}

/** Whether the Canvas takes this answer. While it is being written, only once its creation is whole. */
export function isReadyForCanvas(content: string, isWriting: boolean): boolean {
  if (isWriting && (isCreationUnfinished(content) || isPageUnfinished(content))) return false;
  return isCanvasRenderableContent(content);
}

export interface CanvasSource {
  type: BuilderArtifactType;
  /** The page, or "". */
  html: string;
  /** The document, or "". */
  markdown: string;
  /** What "Copy" gives. */
  copy: string;
  /** What "Save" gives, or null for a project, which is saved as a ZIP. */
  save: CanvasFile | null;
}

/** What the user made in this answer, out of the artifact envelope it came in. */
export function canvasSource(content: string): CanvasSource {
  const artifact = parseBuilderArtifact(content);
  if (artifact?.type === "react-app" || artifact?.type === "nextjs-bundle") {
    return { type: artifact.type, html: "", markdown: "", copy: projectText(artifact.payload.files), save: null };
  }
  if (artifact?.type === "page" || (!artifact && isHTMLContent(content))) {
    const html = artifact?.type === "page" ? artifact.payload.html : extractHTML(content);
    return { type: "page", html, markdown: "", copy: html, save: pageFile(html) };
  }
  const markdown = artifact?.type === "document" ? artifact.payload.markdown : content;
  return { type: "document", html: "", markdown, copy: markdown, save: documentFile(markdown) };
}
