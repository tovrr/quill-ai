import { compile } from "tailwindcss";
import { parseJsLiteral, readJsLiteral } from "@/lib/builder/js-literal";
import { PAGE_BASELINE_STYLE, classNamesOf, projectUsesTailwind, usesTailwind } from "@/lib/builder/page-styles";
import { TAILWIND_PREFLIGHT, TAILWIND_THEME } from "@/lib/builder/page-tailwind-css";

/**
 * Gives a generated page the CSS of its Tailwind classes. The preview blocks every CDN, so the
 * classes would do nothing there: a raw document, or white text on a missing dark background.
 * Loaded on demand (page-tailwind-client.ts): Tailwind itself weighs about 260 KB.
 */

const STYLE_BLOCK = /<style\b([^<>]*)>((?:(?!<style\b)[\s\S])*?)<\/style>/gi;

/** Models write Tailwind 3, where a border without a colour is light grey and a button has a hand cursor. */
const VERSION_3_DEFAULTS = `
*, ::after, ::before, ::backdrop, ::file-selector-button { border-color: var(--color-gray-200, currentcolor); }
button:where(:not(:disabled)), :where([role="button"]:not(:disabled)) { cursor: pointer; }
`;

/** `bg-black bg-opacity-50` is gone in Tailwind 4: written `bg-black/50`, or the colour would be opaque. */
function withOpacitySuffix(html: string): string {
  return html.replace(/(\sclass(?:Name)?\s*=\s*)("[^"]*"|'[^']*')/gi, (attribute, start: string, quoted: string) => {
    if (!/-opacity-\d/.test(quoted)) return attribute;
    const names = quoted.slice(1, -1).split(/\s+/);
    const opacities = new Map<string, string>();
    for (const name of names) {
      const match = /^((?:[\w-]+:)*(?:bg|text|border))-opacity-(\d{1,3})$/.exec(name);
      if (match && !opacities.has(match[1])) opacities.set(match[1], match[2]);
    }
    const next = names.map((name) => {
      const match = /^((?:[\w-]+:)*(?:bg|text|border))-(?!opacity-)(?:[a-z]+-\d{2,3}|black|white)$/.exec(name);
      const opacity = match && opacities.get(match[1]);
      return opacity ? `${name}/${opacity}` : name;
    });
    return `${start}${quoted[0]}${next.join(" ")}${quoted[0]}`;
  });
}

/**
 * Colour names models write although Tailwind has none: the class did nothing, and white text stayed
 * on a light page. Each takes the shades of a colour Tailwind has, and one of them for the bare name
 * (`bg-navy`). A page's own colour wins.
 */
const MISSING_COLORS: Record<string, [real: string, bareShade: string]> = {
  brown: ["amber", "800"],
  coffee: ["amber", "900"],
  cream: ["amber", "50"],
  beige: ["stone", "100"],
  gold: ["yellow", "500"],
  navy: ["blue", "950"],
  burgundy: ["red", "900"],
};
const MISSING_COLORS_THEME = Object.entries(MISSING_COLORS)
  .flatMap(([name, [real, bareShade]]) =>
    [...TAILWIND_THEME.matchAll(new RegExp(`--color-${real}-(\\d+): ([^;]+);`, "g"))].flatMap(([, shade, value]) => [
      `--color-${name}-${shade}: ${value};`,
      ...(shade === bareShade ? [`--color-${name}: ${value};`] : []),
    ]),
  )
  .join("\n");

/** `ring` alone was a 3px blue line in Tailwind 3. */
const DEFAULT_THEME = `@theme default {
--default-ring-width: 3px;
--default-ring-color: rgb(59 130 246 / 0.5);
${MISSING_COLORS_THEME}
}`;

/**
 * `background: linear-gradient(to right, var(--tw-gradient-stops, ...))` in a page's own rule: in
 * Tailwind 4 the stops hold the direction too, and a second one makes the gradient invalid. The rule
 * gives its direction to the stops, and keeps it in the fallback. Classes are left as they are.
 */
function withOneGradientDirection(html: string): string {
  return html.replace(STYLE_BLOCK, (block) =>
    block.replace(
      /(background(?:-image)?\s{0,9}:[^;{}]{0,200}?gradient\()([^(),;{}]{1,60}),\s*var\(--tw-gradient-stops/gi,
      "--tw-gradient-position: $2; $1var(--tw-gradient-stops, $2",
    ),
  );
}

/** The page's own `tailwind.config = {...}`: its colours, fonts and animations. */
function configOf(html: string, start = /tailwind\.config\s*=\s*(?=\{)/.exec(html)): Record<string, unknown> | null {
  if (!start) return null;
  const config = parseJsLiteral(html.slice(start.index + start[0].length));
  if (typeof config !== "object" || config === null) return null;
  const { theme, darkMode } = config as Record<string, unknown>;
  return { ...(theme ? { theme } : {}), ...(darkMode ? { darkMode } : {}) };
}

/** Up to its own semicolon: the address of a font can hold one (`wght@400;700`). */
const TAILWIND_STATEMENT =
  /@(?:import|tailwind|config|plugin|source)\b(?:"[^"]{0,2000}"|'[^']{0,2000}'|\([^)]{0,2000}\)|[^;"'(]){0,500};/g;

/** The address of a font, not Tailwind itself: `@import url("https://fonts.googleapis.com/...")`. */
const REMOTE_IMPORT = /^@import\s*(?:url\(\s*)?["']?(?:https?:)?\/\/(?![\s\S]*tailwind)/i;

/** The rules a browser can read by itself. */
function withoutApply(css: string): string {
  return css.replace(/@apply\b[^;{}]*;?/g, "");
}

function hasPairedBraces(css: string): boolean {
  const rules = css.replace(/\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\\n]|\\[\s\S])*"?|'(?:[^'\\\n]|\\[\s\S])*'?/g, "");
  return rules.split("{").length === rules.split("}").length;
}

/** A CSS written for Tailwind: what is to be compiled, and what stays where it was. */
function splitTailwindCss(css: string): { own: string; kept: string } {
  const imports = (css.match(TAILWIND_STATEMENT) ?? []).filter((statement) => REMOTE_IMPORT.test(statement)).join("\n");
  const own = css
    .replace(TAILWIND_STATEMENT, "")
    // Inside a layer these rules would lose to every rule outside of one.
    .replace(/@layer\s+(?:base|components|utilities)\s*\{/g, "@media all {");
  if (own.length <= 100_000 && hasPairedBraces(own)) return { own, kept: imports };
  return { own: "", kept: `${imports}\n${withoutApply(own)}` };
}

/** Style blocks only Tailwind can read (`@apply`, `type="text/tailwindcss"`) leave the page to be compiled. */
function takeTailwindBlocks(html: string): { html: string; css: string } {
  let css = "";
  const rest = html.replace(STYLE_BLOCK, (block, attributes: string, content: string) => {
    if (!/text\/tailwindcss/i.test(attributes) && !/@apply\b/.test(content)) return block;
    const { own, kept } = splitTailwindCss(content);
    css += `\n${own}`;
    return kept && `<style>${kept}</style>`;
  });
  return { html: rest, css };
}

async function buildCss(css: string, config: Record<string, unknown> | null, candidates: string[]): Promise<string> {
  const source = config ? `@config "page";\n${css}` : css;
  const { build } = await compile(source, {
    loadModule: async () => ({ path: "page", base: "", module: config ?? {} }) as never,
  });
  // The CSS goes inside a <style> element.
  return build(candidates).replace(/<\//g, "<\\/");
}

/**
 * The colours the page declares as CSS variables, for its classes: `--brand: #a40` and `bg-brand`.
 * `reference inline`: the classes read the page's variable, which is not declared a second time.
 */
function pageColors(styles: string): string {
  const names = new Set(
    [...styles.matchAll(/(?<![\w-])--([a-z][\w-]*)\s*:\s*(?:#[\da-f]{3,8}\b|(?:rgb|hsl|oklch)a?\()/gi)].map((match) => match[1]),
  );
  const lines = [...names].map((name) => `--color-${name.replace(/^color-/, "")}: var(--${name});`);
  return lines.length > 0 ? `@theme reference inline {\n${lines.join("\n")}\n}` : "";
}

/** The colours, utilities and variants a page's Tailwind block defines, without its rules. */
function definitionsOf(css: string): string {
  const start = /@(?:theme|utility|custom-variant)\b/g;
  let found = "";
  for (let match = start.exec(css); match; match = start.exec(css)) {
    let depth = 0;
    let end = match.index;
    for (; end < css.length; end += 1) {
      if (css[end] === "{") depth += 1;
      else if (css[end] === "}") depth -= 1;
      if ((css[end] === "}" && depth === 0) || (css[end] === ";" && depth === 0)) break;
    }
    if (end === css.length) break;
    found += `${css.slice(match.index, end + 1)}\n`;
    start.lastIndex = end + 1;
  }
  return found;
}

/**
 * Every text that can be a class: whole names from the `class` attributes, as `font-['Inter']` or
 * `[&>p]:mt-4` hold quotes and signs, and words from the rest, as a script can add a class.
 */
function candidatesOf(html: string): string[] {
  const names = classNamesOf(html).map((name) =>
    name.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, entity: string) => ENTITIES[entity]),
  );
  // Longer than any class: an image in the page, or a text that is not a class.
  return [...new Set([...names, ...html.split(/[\s"'`<>=;]+/)])].filter((name) => name.length <= 500);
}
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" };

type PageCss = {
  base: string;
  /** The page's own rules as they were written, when Tailwind cannot compile them. */
  raw?: string;
  plain: string;
  variants: string;
};

/** The theme a page's rules and classes are read with, its own CSS variables included. */
function themeOf(html: string): string {
  const styles = [...html.matchAll(STYLE_BLOCK)].map((block) => block[2]).join("\n");
  return `${TAILWIND_THEME}\n${DEFAULT_THEME}\n${pageColors(styles)}`;
}

async function compilePage(html: string, config: Record<string, unknown> | null, own: string): Promise<PageCss> {
  const candidates = candidatesOf(html);
  const isVariant = (name: string) => name.replace(/\[[^\]]*\]/g, "").includes(":");
  const css = themeOf(html);
  return {
    base: await buildCss(`${css}\n${TAILWIND_PREFLIGHT}\n${VERSION_3_DEFAULTS}`, config, []),
    plain: await buildCss(`${css}\n${own}\n@tailwind utilities;`, config, candidates.filter((name) => !isVariant(name))),
    variants: await buildCss(`${css}\n${definitionsOf(own)}\n@tailwind utilities;`, config, candidates.filter(isVariant)),
  };
}

const UNREADABLE_CLASS = /^Cannot apply (?:unknown )?utility class `([^`]+)`/;

/** `@apply btn font-bold` where `btn` is a class of the page: only `btn` is dropped. */
async function withReadableApply(html: string, config: Record<string, unknown> | null, own: string): Promise<string> {
  const theme = themeOf(html);
  let css = own;
  for (let tries = 0; tries < 20 && /@apply\b/.test(css); tries += 1) {
    const error = await buildCss(`${theme}\n${css}`, config, []).then(() => null, String);
    const name = error && UNREADABLE_CLASS.exec(error.replace(/^\w*Error: /, ""))?.[1];
    if (!name) return css;
    css = css.replace(/@apply\b([^;{}]*)/g, (_, names: string) => {
      const rest = names.split(/\s+/).filter((one) => one && one.replace(/^!|!$/g, "") !== name.replace(/^!|!$/g, ""));
      return rest.some((one) => one !== "!important") ? `@apply ${rest.join(" ")}` : "";
    });
  }
  return css;
}

/** A mistake in the page's own config or rules must not cost it all its styles. */
async function compileWithFallback(html: string, config: Record<string, unknown> | null, own: string): Promise<PageCss | null> {
  const asWritten = await compilePage(html, config, own).catch(() => null);
  if (asWritten) return asWritten;
  const readable = withoutApply(own);
  const applied = await withReadableApply(html, config, own);
  for (const [pageConfig, pageCss] of [[config, applied], [config, readable], [null, readable], [config, ""], [null, ""]] as const) {
    const css = await compilePage(html, pageConfig, pageCss).catch(() => null);
    if (css) return pageCss || !readable.trim() ? css : { ...css, raw: readable.replace(/<\//g, "<\\/") };
  }
  return null;
}

/** For the start of the head. A mistake in the raw rules stays in their own element. */
function headStyles({ base, raw, plain }: PageCss, first = ""): string {
  return raw
    ? `<style id="nirlo-tailwind">\n${first}${base}</style><style>${raw}</style><style>\n${plain}</style>`
    : `<style id="nirlo-tailwind">\n${first}${base}\n${plain}</style>`;
}

/** Tailwind itself, not a file that only has its name: `cdn.tailwindcss.com`, `npm/tailwindcss@2/dist/tailwind.min.css`. */
const TAILWIND_ADDRESS = String.raw`\s{0,9}=\s{0,9}["']?[^"'\s<>]{0,2000}(?:(?<!@)tailwindcss(?:-cdn)?(?![\w-])|@tailwindcss\/browser|\/tailwind(?:\.min)?\.(?:css|js))`;
const TAILWIND_SCRIPT = new RegExp(String.raw`<script\b(?=[^<>]{0,2000}\bsrc${TAILWIND_ADDRESS})[^<>]*>\s*<\/script>`, "gi");
const TAILWIND_SHEET = new RegExp(
  String.raw`<link\b(?=[^<>]{0,2000}\brel\s{0,9}=\s{0,9}["']?stylesheet)(?=[^<>]{0,2000}\bhref${TAILWIND_ADDRESS})[^<>]*>`,
  "gi",
);
const INLINE_SCRIPT = /(<script\b[^<>]*>)((?:(?!<script\b)[\s\S])*?)<\/script>/gi;
/** A script that holds data: a line of code would break it. */
const DATA_SCRIPT = /\btype\s{0,9}=(?!\s{0,9}["']?(?:module|[\w/-]{0,60}(?:javascript|babel|jsx)))/i;

/** True when the script sets the config and does nothing else. */
function isOnlyConfig(code: string): boolean {
  const start = /^\s*(?:window\.)?tailwind\.config\s*=\s*(?=\{)/.exec(code);
  if (!start) return false;
  const literal = readJsLiteral(code.slice(start[0].length));
  return literal !== null && ["", ";"].includes(code.slice(start[0].length + literal.end).trim());
}

/**
 * Outside of the Canvas the CDN would answer, and run another version of Tailwind over these styles:
 * gradients would disappear and moves count twice. A script that also does something else stays
 * whole, with an object to hold the config it sets.
 */
function withoutTailwindScripts(html: string): string {
  return html
    .replace(TAILWIND_SCRIPT, "")
    .replace(TAILWIND_SHEET, "")
    .replace(INLINE_SCRIPT, (script, tag: string, code: string) => {
      if (!/\btailwind\.config\b/.test(code) || DATA_SCRIPT.test(tag)) return script;
      return isOnlyConfig(code) ? "" : `${tag}window.tailwind = window.tailwind || { config: {} };${code}</script>`;
    });
}

/** The page with its Tailwind styles inside it, or the same page when it does not use Tailwind. */
export async function withTailwindStyles(source: string): Promise<string> {
  if (!usesTailwind(source)) return source;
  const page = takeTailwindBlocks(withOneGradientDirection(withOpacitySuffix(source.replace(PAGE_BASELINE_STYLE, ""))));
  if (classNamesOf(page.html).length === 0) return source;

  const css = await compileWithFallback(page.html, configOf(page.html), page.css);
  if (!css) return source;

  // The page's own rules win over the plain classes (`hero-text text-4xl`), and `md:flex` or
  // `hover:underline` win over both, even when the page copied `.hidden` by hand.
  const base = headStyles(css);
  const variants = `<style id="nirlo-tailwind-variants">\n${css.variants}</style>`;
  let html = withoutTailwindScripts(page.html);
  html = /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, (head) => head + base) : withoutHead(html, base);
  return /<\/head>/i.test(html)
    ? html.replace(/<\/head>/i, (end) => variants + end)
    : html.replace(base, () => base + variants);
}

/** Keeps a doctype first: anything before it puts the page in quirks mode. */
function withoutHead(html: string, style: string): string {
  const start = /^\s*(?:<!doctype[^>]*>)?\s*(?:<html\b[^>]*>)?/i.exec(html)?.[0] ?? "";
  return start + style + html.slice(start.length);
}

const CONFIG_FILE = /(?:^|\/)tailwind\.config\.(?:js|cjs|mjs|ts)$/;
const EXPORTED = String.raw`(?:\bmodule\.exports\s{0,9}=|\bexport\s{1,9}default\b)\s{0,9}`;
/** `module.exports = {`, `export default {`, or `const config: Config = {` when `config` is exported. */
function configObject(code: string): RegExpExecArray | null {
  const name = new RegExp(`${EXPORTED}(\\w{1,60})`).exec(code)?.[1];
  const declared = String.raw`\bconst\s{1,9}${name}(?:\s{0,9}:\s{0,9}\w{1,60})?\s{0,9}=\s{0,9}(?=\{)`;
  return new RegExp(name ? declared : `${EXPORTED}(?=\\{)`).exec(code);
}
/** What only Tailwind can read in a CSS file. */
const TAILWIND_CSS = /@(?:apply|tailwind|theme|layer|utility|custom-variant|config|plugin|source)\b|@import\s{0,9}["']tailwindcss/;

/** The config of a project, without its plugins: they are packages, and the preview installs none. */
function projectConfigOf(files: Record<string, string>): Record<string, unknown> | null {
  const text = Object.entries(files).find(([path]) => CONFIG_FILE.test(path))?.[1];
  const page = Object.entries(files).find(([path]) => /(?:^|\/)index\.html$/.test(path))?.[1];
  if (text === undefined) return page === undefined ? null : configOf(page);
  const code = text.replace(/\brequire\([^()]{0,200}\)(?:\([^()]{0,500}\))?/g, "null");
  return configOf(code, configObject(code));
}

export type StyledProject = {
  files: Record<string, string>;
  /** For the end of the head: the page's own CSS files come after it, and win over the plain classes. */
  head: string;
  /** For the start of the body, after those files: `md:flex` wins over a `.hidden` of the page. */
  body: string;
};

/** The files of a React project and the CSS of their Tailwind classes, or null when it uses none. */
export async function styleProject(files: Record<string, string>): Promise<StyledProject | null> {
  if (!projectUsesTailwind(files)) return null;
  const styled: Record<string, string> = {};
  let own = "";
  let code = "";
  let plainCss = "";
  for (const [path, text] of Object.entries(files)) {
    if (/\.css$/i.test(path)) {
      const css = TAILWIND_CSS.test(text) ? splitTailwindCss(text) : { own: "", kept: text };
      own += `\n${css.own}`;
      plainCss += `\n${text}`;
      styled[path] = css.kept;
    } else {
      styled[path] = /\.(?:[jt]sx?|html)$/i.test(path) ? withOpacitySuffix(text) : text;
      if (!CONFIG_FILE.test(path)) code += `\n${styled[path]}`;
    }
  }
  const css = await compileWithFallback(`<style>${plainCss}</style>${code}`, projectConfigOf(files), own);
  if (!css) return null;
  return {
    files: styled,
    // A white page with black text, as in any browser: what a project expects when it sets no colour.
    head: headStyles(css, "body { background: #fff; color: #000; }\n"),
    body: `<style id="nirlo-tailwind-variants">\n${css.variants}</style>`,
  };
}
