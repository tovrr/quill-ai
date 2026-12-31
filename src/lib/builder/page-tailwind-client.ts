import type { CanvasFile } from "@/lib/builder/canvas-files";
import { embedPageImages } from "@/lib/builder/page-images-client";
import { projectUsesTailwind, usesTailwind } from "@/lib/builder/page-styles";

/** The page with the CSS of its Tailwind classes. Tailwind is downloaded only for a page that needs it. */
export async function embedTailwind(html: string): Promise<string> {
  if (!usesTailwind(html)) return html;
  try {
    const { withTailwindStyles } = await import("@/lib/builder/page-tailwind");
    return await withTailwindStyles(html);
  } catch (error) {
    console.warn("[canvas] the Tailwind styles were not added", error);
    // Not downloaded, or not compiled: the page is still shown, with the styles it has.
    return html;
  }
}

type ReactPreview = {
  files: Record<string, string>;
  addStyles: (html: string) => string;
  /** What `addStyles` adds to the document. */
  styles?: { head: string; body: string };
};

/** The files to preview, and what adds the CSS of their Tailwind classes to the preview's document. */
export async function styledReactPreview(files: Record<string, string>): Promise<ReactPreview> {
  const plain: ReactPreview = { files, addStyles: (html) => html };
  if (!projectUsesTailwind(files)) return plain;
  try {
    const { styleProject } = await import("@/lib/builder/page-tailwind");
    const project = await styleProject(files);
    if (!project) return plain;
    return {
      files: project.files,
      styles: { head: project.head, body: project.body },
      // The first of each: they come before the project's files in the document.
      addStyles: (html) => html.replace("</head>", (end) => project.head + end).replace("<body>", (start) => start + project.body),
    };
  } catch (error) {
    console.warn("[canvas] the Tailwind styles were not added", error);
    return plain;
  }
}

/** What a saved file holds: a page gets its Tailwind styles, any file the images of the conversation. */
export async function savedFileText(file: CanvasFile, chatId: string | null | undefined): Promise<string> {
  const text = file.mime === "text/html" ? await embedTailwind(file.text) : file.text;
  return embedPageImages(text, chatId);
}
