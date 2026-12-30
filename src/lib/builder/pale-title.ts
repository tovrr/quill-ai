/**
 * A white title on a pale background cannot be read. This finds the sure cases in the code of a page,
 * for the builder to correct: a title in white whose nearest background is known to be pale. Anything
 * else (a picture, a variable, a transparent layer, a rule this does not read) is not reported.
 *
 * It does not work out which rule wins: every colour that the CSS gives to an element must be white,
 * and every background pale. CSS that can paint and whose target is not clear ends the reading.
 */
const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const TAG = /<(\/?)([a-z][a-z0-9-]{0,40})((?:"[^"]{0,2000}"|'[^']{0,2000}'|[^"'<>]){0,2000})>/gi;
/** What is inside is not read as tags. */
const OPAQUE = /^(?:script|style|svg|template|noscript|textarea)$/;
const STATE = /:(?:hover|focus|focus-visible|focus-within|active|visited)\b/;
const PALE_SHADE =
  /^(?:white|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200))$/;
const BACKGROUND = /^background(?:-color|-image)?$/;
const COLOR = /^(?:color|-webkit-text-fill-color)$/;
/** A declaration that can change what this reads. */
const PAINTS = /(?:^|[;{\s])(?:background(?:-color|-image)?|color|-webkit-text-fill-color|position|all|grid-(?:area|row|column)(?:-start)?)\s?:|@apply/;
/** Parts that the browser draws elsewhere: never behind a title. */
const ELSEWHERE = /::(?:-webkit-scrollbar|selection|-moz-selection|placeholder|marker|backdrop|file-selector-button)/;
/** Style sheets that bring only letters or icons. */
const LETTERS = /font|icon/;
/** Light enough for white to have a contrast under 2. */
const PALE_LIGHT = 0.5;
const MAX_TITLES = 20;
const MAX_DEPTH = 60;

type Paint = "pale" | "other";
type Element = { tag: string; classes: string[]; id: string; style: string; title: string; parent: Element | null; children: Element[] };

function light(color: string): number | null {
  if (color === "white") return 1;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(color)?.[1];
  const parts = hex
    ? (hex.length === 3 ? [...hex].map((digit) => digit + digit) : hex.match(/../g)!).map((part) => parseInt(part, 16))
    : /^rgb\((\d+)[ ,]+(\d+)[ ,]+(\d+)\)$/.exec(color)?.slice(1).map(Number);
  if (!parts) return null;
  const [red, green, blue] = parts.map((part) => (part <= 10 ? part / 3295 : ((part / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Every value that a list of declarations gives to a property. */
function declared(css: string, name: RegExp): string[] {
  return css.split(";").flatMap((line) => {
    const colon = line.indexOf(":");
    return colon > 0 && name.test(line.slice(0, colon).trim()) ? [line.slice(colon + 1).trim()] : [];
  });
}

function paintOf(value: string): Paint {
  const colors = /^linear-gradient\(/.test(value) ? value.slice(16).match(/#[0-9a-f]+|rgba?\([^)]*\)|\b(?!to\b|deg\b)[a-z-]+\b(?!\()/g) : [value];
  const sides = /^(?:top|bottom|left|right|deg)$/;
  const read = (colors ?? []).filter((color) => !sides.test(color)).map(light);
  return read.length > 0 && read.every((one) => one !== null && one > PALE_LIGHT) ? "pale" : "other";
}

/** The text without its comments; one that is never closed takes the rest. */
function without(text: string, start: string, end: string): string {
  let kept = "";
  let from = 0;
  for (let at = text.indexOf(start); at >= 0; at = text.indexOf(start, from)) {
    kept += text.slice(from, at);
    const close = text.indexOf(end, at + start.length);
    if (close < 0) return kept;
    from = close + end.length;
  }
  return kept + text.slice(from);
}

/** The elements of the page in order, with the text that an h1 or h2 starts with, and its CSS; null when some of it is elsewhere. */
function elementsOf(html: string): { elements: Element[]; css: string } | null {
  const all: Element[] = [];
  const css: string[] = [];
  // A page without these tags has them all the same, and the CSS can paint them.
  const root = (tag: string, parent: Element | null): Element => ({ tag, classes: [], id: "", style: "", title: "", parent, children: [] });
  const body = root("body", root("html", null));
  const open: Element[] = [];
  const counts = new Map<string, number>();
  const source = without(html, "<!--", "-->");
  const lower = source.toLowerCase();
  TAG.lastIndex = 0;
  let from = 0;
  for (let match = TAG.exec(source); match; match = TAG.exec(source)) {
    // A tag that is too long to be read.
    if (/<[a-z]/i.test(source.slice(from, match.index))) return null;
    from = TAG.lastIndex;
    const tag = match[2].toLowerCase();
    if (match[1]) {
      // A closing tag without its opening one closes nothing.
      while (counts.get(tag)) {
        const closed = open.pop()!.tag;
        counts.set(closed, counts.get(closed)! - 1);
        if (closed === tag) break;
      }
      continue;
    }
    if (OPAQUE.test(tag)) {
      const end = lower.indexOf(`</${tag}`, TAG.lastIndex);
      if (end < 0) break;
      if (tag === "style" && /\smedia\s?=/i.test(match[3])) return null;
      if (tag === "style") css.push(without(lower.slice(TAG.lastIndex, end), "/*", "*/"));
      TAG.lastIndex = from = end;
      continue;
    }
    const attributes = new Map<string, string>();
    for (const one of match[3].matchAll(/([^\s"'=<>/]{1,100})\s{0,9}=\s{0,9}(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      const name = one[1].toLowerCase();
      if (!attributes.has(name)) attributes.set(name, one[2] ?? one[3] ?? one[4]);
    }
    if (tag === "link" && /stylesheet/i.test(attributes.get("rel") ?? "") && !LETTERS.test((attributes.get("href") ?? "").toLowerCase())) return null;
    const above = open.at(-1) ?? null;
    if (above?.tag === "html") body.parent = above;
    const parent = /^(?:html|head|body)$/.test(tag) ? (above ?? (tag === "html" ? null : body.parent)) : above && above.tag !== "html" ? above : body;
    const element: Element = {
      tag,
      classes: (attributes.get("class") ?? "").split(/\s+/).filter(Boolean),
      id: (attributes.get("id") ?? "").toLowerCase(),
      style: `${attributes.has("bgcolor") ? `background:${attributes.get("bgcolor")};` : ""}${attributes.get("style") ?? ""}`.toLowerCase(),
      title: /^h[12]$/.test(tag) ? source.slice(TAG.lastIndex, TAG.lastIndex + 200).split("<")[0].trim() : "",
      parent,
      children: [],
    };
    parent?.children.push(element);
    all.push(element);
    if (!VOID.test(tag) && !match[3].endsWith("/")) {
      open.push(element);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return { elements: all, css: css.join("\n") };
}

type Rules = { plain: Map<string, string>; unknown: Set<string> };

/**
 * Plain rules (.hero, #hero, section). Every other selector that names an element gives it an unknown
 * look. Null when a rule can paint and what it paints is not clear.
 */
function rulesOf(css: string): Rules | null {
  const plain = new Map<string, string>();
  const unknown = new Set<string>();
  const around: string[] = [];
  let from = 0;
  for (const { 0: mark, index } of css.matchAll(/[{};]/g)) {
    const text = css.slice(from, index).trim();
    if (mark === "{") {
      // A rule inside another one, after declarations: they would be read with the wrong rule.
      if (text.includes(";") && PAINTS.test(text.slice(0, text.lastIndexOf(";")))) return null;
      around.push(text);
    }
    if (mark === ";" && around.length > 0) continue;
    from = index + 1;
    if (mark === ";" && text.startsWith("@import") && !LETTERS.test(text)) return null;
    if (mark !== "}") continue;
    const selectors = around.pop() ?? "";
    if (!PAINTS.test(text)) {
      if (around.length === 0 && /^[.#]?[\w-]+$/.test(selectors)) plain.set(selectors, `${plain.get(selectors) ?? ""};${text}`);
      continue;
    }
    if (selectors.startsWith("@") || around.some((one) => one.includes("keyframes"))) return null;
    for (const selector of selectors.split(",").map((one) => one.trim())) {
      if ((STATE.test(selector) && !selector.includes(":not(")) || ELSEWHERE.test(selector)) continue;
      if (around.length === 0 && /^[.#]?[\w-]+$/.test(selector) && !text.includes("@apply")) {
        plain.set(selector, `${plain.get(selector) ?? ""};${text}`);
        continue;
      }
      // The last element that the selector names, without its states.
      const last = (selector.split(/[\s>+~]+/).at(-1) ?? "").split(/[:[]/)[0];
      if (!/^[.#\w-]+$/.test(last)) return null;
      for (const name of last.match(/[.#]?[\w-]+/g)!) unknown.add(name);
    }
  }
  // The browser closes the last rule by itself.
  return PAINTS.test(css.slice(from)) ? null : { plain, unknown };
}

/** The text of each unreadable title. */
export function paleTitles(html: string): string[] {
  const read = elementsOf(html);
  if (!read) return [];
  const { elements, css } = read;
  const titles = elements.filter((element) => element.title).slice(0, MAX_TITLES);
  if (titles.length === 0) return [];
  const rulesRead = rulesOf(css);
  if (!rulesRead) return [];
  const { plain, unknown } = rulesRead;
  const names = ({ tag, id, classes }: Element) => [tag, ...classes.map((one) => `.${one.toLowerCase()}`), `#${id}`];
  const isUnknown = (element: Element) => names(element).some((name) => unknown.has(name));
  const rules = (element: Element) => [...names(element).map((name) => plain.get(name) ?? ""), element.style].join(";");

  const background = (element: Element): Paint | null => {
    if (isUnknown(element) || /url\(|var\(/.test(rules(element))) return "other";
    const own = element.classes.filter((name) => /^(?:!?bg-|from-|via-|to-)/.test(name) || /:(?:bg|from|via|to)-/.test(name) && !/hover:|focus|active:/.test(name));
    const values = declared(rules(element), BACKGROUND);
    if (own.length && values.length) return "other";
    if (values.length) {
      if (values.every((value) => /^(?:none|transparent)$/.test(value))) return null;
      return values.every((value) => paintOf(value) === "pale") ? "pale" : "other";
    }
    const colors = own.filter((name) => !/^bg-(?:gradient-|linear-|cover|center|fixed|no-repeat)/.test(name));
    if (!own.length) return null;
    return colors.length && colors.every((name) => PALE_SHADE.test(name.replace(/^[a-z]+-/, ""))) ? "pale" : "other";
  };
  const white = (element: Element): boolean | null => {
    if (isUnknown(element)) return false;
    const own = element.classes.filter((name) => /(?:^|:)text-(?:white|black|transparent|current|inherit|\[|[a-z]+-\d+)/.test(name) && !/hover:|focus|active:/.test(name));
    const values = declared(rules(element), COLOR);
    if (own.length && values.length) return false;
    if (own.length) return own.every((name) => name === "text-white");
    return values.length ? values.every((value) => (light(value) ?? 0) > 0.95) : null;
  };
  const floats = (element: Element) => isUnknown(element) || element.classes.some((name) => /(?:^|:)(?:absolute|fixed|(?:col|row)-start-.*|\[grid-.*)$/.test(name)) || /position\s*:\s*(?:absolute|fixed)|grid-(?:area|row|column)/.test(rules(element));

  const shaded = (element: Element) => declared(rules(element), /^text-shadow$/).length > 0 || element.classes.some((name) => name.includes("text-shadow"));

  return titles.filter((title) => {
    const chain: Element[] = [];
    for (let one: Element | null = title; one; one = one.parent) {
      if (chain.push(one) > MAX_DEPTH) return false;
    }
    if (!chain.map(white).find((color) => color !== null)) return false;
    // Without any background, the page itself is white.
    const at = chain.findIndex((one) => background(one) !== null);
    if (at >= 0 && background(chain[at]) !== "pale") return false;
    return (at < 0 ? chain : chain.slice(0, at + 1)).every(
      (one) => !shaded(one) && !floats(one) && !one.children.some((child) => !chain.includes(child) && (/^(?:img|video|canvas|picture)$/.test(child.tag) || floats(child))),
    );
  }).map((title) => title.title.slice(0, 80));
}
