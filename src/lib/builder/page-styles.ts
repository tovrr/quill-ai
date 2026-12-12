/**
 * A `page` artifact is shown in an iframe with no network styling to lean on: the builder
 * prompt asks for inline CSS. These helpers tell whether the HTML carries its own styles and,
 * when it does not, give the preview a small baseline so it never renders as a raw document
 * (serif font, blue underlined links, SVGs stretched to the full width).
 */

const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const STYLE_ATTRIBUTE = /\sstyle\s*=\s*("[^"]*:[^"]*"|'[^']*:[^']*')/gi;
/** Inline style attributes needed before a page without a <style> block counts as styled. */
const MIN_STYLE_ATTRIBUTES = 5;

/**
 * True when the HTML styles itself: a non-empty <style> block, or several inline style
 * attributes. Utility classes (Tailwind and the like) and external stylesheets or CDNs do not
 * count: in the sandboxed preview nothing loads them.
 */
export function pageHasOwnStyles(html: string): boolean {
  for (const match of html.matchAll(STYLE_BLOCK)) {
    if (match[1].replace(/\/\*[\s\S]*?\*\//g, "").trim().length > 0) return true;
  }
  return (html.match(STYLE_ATTRIBUTE)?.length ?? 0) >= MIN_STYLE_ATTRIBUTES;
}

export const PAGE_BASELINE_STYLE = `<style id="quill-baseline">
:root { color-scheme: light; }
body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.6; color: #1a1a1a; background: #ffffff; }
body > * { max-width: 72rem; margin-left: auto; margin-right: auto; padding-left: 1.25rem; padding-right: 1.25rem; box-sizing: border-box; }
h1, h2, h3 { line-height: 1.2; }
a { color: inherit; text-decoration: none; font-weight: 500; }
nav a { margin-right: 1rem; }
img, video, canvas { max-width: 100%; height: auto; }
svg:not([width]):not([height]) { width: 100%; max-width: 32rem; max-height: 50vh; height: auto; display: block; margin: 1rem auto; }
button, .btn, [role="button"] { font: inherit; padding: 0.6rem 1.1rem; border-radius: 0.5rem; border: 1px solid #d4d4d8; background: #f4f4f5; cursor: pointer; }
section { padding-top: 2rem; padding-bottom: 2rem; }
</style>`;

/** Adds the baseline styles in front of the page's own head content, only for unstyled pages. */
export function withPreviewBaseline(html: string): string {
  if (!html.trim() || pageHasOwnStyles(html)) return html;
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, (head) => `${head}${PAGE_BASELINE_STYLE}`);
  return `${PAGE_BASELINE_STYLE}${html}`;
}
