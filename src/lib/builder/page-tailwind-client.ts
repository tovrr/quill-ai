import type { CanvasFile } from "@/lib/builder/canvas-files";
import { withReadableText } from "@/lib/builder/page-contrast";
import { embedPageImages } from "@/lib/builder/page-images-client";
import { usesTailwind } from "@/lib/builder/page-styles";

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

/** What a saved file holds: a page gets its Tailwind styles, any file the images of the conversation. */
export async function savedFileText(file: CanvasFile, chatId: string | null | undefined): Promise<string> {
  const text = file.mime === "text/html" ? withReadableText(await embedTailwind(file.text)) : file.text;
  return embedPageImages(text, chatId);
}
