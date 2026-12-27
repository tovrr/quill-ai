import { usesTailwind } from "@/lib/builder/page-styles";

/** The page with the CSS of its Tailwind classes. Tailwind is downloaded only for a page that needs it. */
export async function embedTailwind(html: string): Promise<string> {
  if (!usesTailwind(html)) return html;
  try {
    const { withTailwindStyles } = await import("@/lib/builder/page-tailwind");
    return await withTailwindStyles(html);
  } catch {
    // Not downloaded, or not compiled: the page is still shown, with the styles it has.
    return html;
  }
}
