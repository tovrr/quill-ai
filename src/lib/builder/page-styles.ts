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
 * attributes. External stylesheets and CDNs do not count: the sandboxed preview does not load them.
 * Tailwind classes are another matter (`usesTailwind`).
 */
export function pageHasOwnStyles(html: string): boolean {
  for (const match of html.matchAll(STYLE_BLOCK)) {
    if (match[1].replace(/\/\*[\s\S]*?\*\//g, "").trim().length > 0) return true;
  }
  return (html.match(STYLE_ATTRIBUTE)?.length ?? 0) >= MIN_STYLE_ATTRIBUTES;
}

/** Every class name written in the `class` attributes of the page, once. */
export function classNamesOf(html: string): string[] {
  const names = new Set<string>();
  for (const [, double, single] of html.matchAll(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    for (const name of (double ?? single).split(/\s+/)) if (name) names.add(name);
  }
  return [...names];
}

const TAILWIND_LOADED = /<script\b[^<>]*\bsrc\s*=\s*["'][^"']*tailwind|type\s*=\s*["']text\/tailwindcss|\btailwind\.config\s*=/i;
/** Bootstrap shares names with Tailwind (`mt-4`, `text-center`), with other sizes. */
const BOOTSTRAP_LOADED = /<(?:link|script)\b[^>]{0,500}\b(?:href|src)\s{0,9}=\s{0,9}["'][^"']{0,500}bootstrap/i;
/** Class names people do not write by hand: a scale step, a palette colour, a breakpoint. */
const TAILWIND_CLASS =
  /^(?:[a-z][a-z0-9-]*:)*-?(?:(?:[pm][trblxy]?|gap(?:-[xy])?|space-[xy]|[wh]|size|inset(?:-[xy])?|top|left|right|bottom|z|leading|rounded|duration|opacity|scale|grid-cols|col-span)-(?:\d+(?:\.5)?|\[[^\]]+\]|px|auto|full|screen|lg|xl|[2-9]xl)|(?:max|min)-[wh]-(?:\w+|\[[^\]]+\])|(?:bg|text|border|from|via|to|ring|fill|stroke)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}|white|black|transparent)(?:\/\d+)?|text-(?:xs|sm|base|lg|xl|\dxl|center)|font-(?:light|medium|semibold|bold|extrabold)|items-(?:start|center|end)|justify-(?:center|between|around)|bg-gradient-to-[trbl]{1,2}|shadow-(?:sm|md|lg|xl|2xl)|tracking-(?:tight|wide|wider|widest))$/;
/** Different Tailwind classes before a page counts as a Tailwind page: one or two can be its own. */
const MIN_TAILWIND_CLASSES = 5;

/** True when the page is written with Tailwind: the preview then adds the CSS of its classes. */
export function usesTailwind(html: string): boolean {
  let found = 0;
  for (const name of classNamesOf(html)) if (TAILWIND_CLASS.test(name)) found += 1;
  if (found === 0) return false;
  return TAILWIND_LOADED.test(html) || (found >= MIN_TAILWIND_CLASSES && !BOOTSTRAP_LOADED.test(html));
}

/** A project says that it uses Tailwind in its CSS, its config or its package.json. */
const PROJECT_TAILWIND = /@tailwind\s|@import\s{0,9}["']tailwindcss|"tailwindcss"|\btailwind\.config\b|cdn\.tailwindcss\.com/;
const BOOTSTRAP_IMPORT = /["'](?:react-bootstrap|bootstrap)["'/]/;

/** The same for the files of a React project, where a class is any word of the code. */
export function projectUsesTailwind(files: Record<string, string>): boolean {
  const found = new Set<string>();
  for (const [path, text] of Object.entries(files)) {
    if (/\.(?:css|scss|json)$/i.test(path)) continue;
    for (const word of text.split(/[\s"'`]+/)) if (word.length <= 100 && TAILWIND_CLASS.test(word)) found.add(word);
  }
  if (found.size === 0) return false;
  const texts = Object.values(files);
  return (
    texts.some((text) => PROJECT_TAILWIND.test(text)) ||
    (found.size >= MIN_TAILWIND_CLASSES && !texts.some((text) => BOOTSTRAP_IMPORT.test(text)))
  );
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
