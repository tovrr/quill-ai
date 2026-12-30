/**
 * A white title on a pale background cannot be read. This finds the sure cases in the code of a page,
 * for the builder to correct: a title in white whose nearest background is known to be pale. Anything
 * else (a picture, a variable, a transparent layer, a rule this does not read) is not reported.
 */
const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const TAG = /<(\/?)([a-z][a-z0-9-]{0,40})((?:"[^"]{0,2000}"|'[^']{0,2000}'|[^"'<>]){0,2000})>/gi;
/** What is inside is not read as tags. */
const OPAQUE = /^(?:script|style|svg|template|noscript|textarea)$/;
const STATE = /:(?:hover|focus|focus-visible|focus-within|active|visited)\b/;
const PALE_SHADE = /^(?:white|[a-z]+-(?:50|100|200))$/;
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

/** What a list of declarations says of one property; the last one wins. */
function declared(css: string, name: RegExp): string | undefined {
  return css.split(";").reduce<string | undefined>((found, line) => {
    const colon = line.indexOf(":");
    return colon > 0 && name.test(line.slice(0, colon).trim()) ? line.slice(colon + 1).trim() : found;
  }, undefined);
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

/** The elements of the page in order, with the text that an h1 or h2 starts with, and its CSS. */
function elementsOf(html: string): { elements: Element[]; css: string } {
  const all: Element[] = [];
  const css: string[] = [];
  const open: Element[] = [];
  const counts = new Map<string, number>();
  const source = without(html, "<!--", "-->");
  const lower = source.toLowerCase();
  TAG.lastIndex = 0;
  for (let match = TAG.exec(source); match; match = TAG.exec(source)) {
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
      if (tag === "style") css.push(without(lower.slice(TAG.lastIndex, end), "/*", "*/"));
      TAG.lastIndex = end;
      continue;
    }
    const attributes = new Map(
      [...match[3].matchAll(/([a-z-]+)\s?=\s?(?:"([^"]*)"|'([^']*)')/gi)].map((one) => [one[1].toLowerCase(), one[2] ?? one[3]] as const),
    );
    const parent = open.at(-1) ?? null;
    const element: Element = {
      tag,
      classes: (attributes.get("class") ?? "").split(/\s+/).filter(Boolean),
      id: (attributes.get("id") ?? "").toLowerCase(),
      style: (attributes.get("style") ?? "").toLowerCase(),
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

/** Plain rules (.hero, #hero, section). Every other selector is only a name whose look is unknown. */
function rulesOf(css: string): Rules {
  const plain = new Map<string, string>();
  const unknown = new Set<string>();
  const around: string[] = [];
  let from = 0;
  for (const { 0: mark, index } of css.matchAll(/[{};]/g)) {
    const text = css.slice(from, index).trim();
    if (mark === "{") around.push(text);
    if (mark === ";" && around.length > 0) continue;
    from = index + 1;
    if (mark !== "}") continue;
    const selectors = around.pop() ?? "";
    if (!text || selectors.startsWith("@")) continue;
    for (const selector of selectors.split(",").map((one) => one.trim())) {
      if (around.length === 0 && /^[.#]?[\w-]+$/.test(selector)) plain.set(selector, `${plain.get(selector) ?? ""};${text}`);
      else if (/background|color|position/.test(text) && !STATE.test(selector)) {
        // The last element that the selector names, without its pseudo-elements.
        for (const name of (selector.split(/[\s>+~]+/).at(-1) ?? "").split(":")[0].match(/[.#]?[\w-]+/g) ?? []) unknown.add(name);
      }
    }
  }
  return { plain, unknown };
}

/** The text of each unreadable title. */
export function paleTitles(html: string): string[] {
  const { elements, css } = elementsOf(html);
  const titles = elements.filter((element) => element.title).slice(0, MAX_TITLES);
  if (titles.length === 0) return [];
  const { plain, unknown } = rulesOf(css);
  const names = ({ tag, id, classes }: Element) => [tag, ...classes.map((one) => `.${one.toLowerCase()}`), `#${id}`];
  const isUnknown = (element: Element) => names(element).some((name) => unknown.has(name));
  const rules = (element: Element) => [...names(element).map((name) => plain.get(name) ?? ""), element.style].join(";");

  const background = (element: Element): Paint | null => {
    if (isUnknown(element) || /url\(|var\(/.test(rules(element))) return "other";
    const own = element.classes.filter((name) => /^(?:!?bg-|from-|via-|to-)/.test(name) || /:(?:bg|from|via|to)-/.test(name) && !/hover:|focus|active:/.test(name));
    const value = declared(rules(element), /^background(?:-color|-image)?$/);
    if (own.length && value) return "other";
    if (value) return /^(?:none|transparent)$/.test(value) ? null : paintOf(value);
    const colors = own.filter((name) => !/^bg-(?:gradient-|linear-|cover|center|fixed|no-repeat)/.test(name));
    if (!own.length) return null;
    return colors.length && colors.every((name) => PALE_SHADE.test(name.replace(/^[a-z]+-/, ""))) ? "pale" : "other";
  };
  const white = (element: Element): boolean | null => {
    if (isUnknown(element)) return false;
    const own = element.classes.filter((name) => /(?:^|:)text-(?:white|black|transparent|current|inherit|\[|[a-z]+-\d+)/.test(name) && !/hover:|focus|active:/.test(name));
    const value = declared(rules(element), /^color$/);
    if (own.length && value) return false;
    if (own.length) return own.every((name) => name === "text-white");
    return value === undefined ? null : (light(value) ?? 0) > 0.95;
  };
  const floats = (element: Element) => isUnknown(element) || element.classes.some((name) => /^(?:absolute|fixed)$/.test(name)) || /position\s*:\s*(?:absolute|fixed)/.test(rules(element));

  const shaded = (element: Element) => Boolean(declared(rules(element), /^text-shadow$/)) || element.classes.some((name) => name.includes("text-shadow"));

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
