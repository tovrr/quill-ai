import type { BuilderArtifact } from "@/lib/builder/artifacts";
import { asksToInvent, daysOf, factsOf, givesNoFact, numbersFrom } from "@/lib/builder/given-facts";

/** "[Phone number]", "[Prix]": a fact to fill in (FACT_RULES). Not "[0]", "bg-[#fff]", "a[Key]" or a Markdown link. */
const LABEL = /(?<![\w\]-])\[([\p{Lu}\p{Lo}][\p{L}\p{M}\p{Sc}\d '’,&%/.-]{2,60})\](?![(\w])/gu;
/** The same in text (a page, advice), where a label may also start with a small letter. */
const PAGE_LABEL = /(?<![\w\]-])\[(\p{L}[\p{L}\p{M}\p{Sc}\d '’,&%/.-]{2,60})\](?![(\w])/gu;
/** "[A-Fa-f0-9]" in a pattern. Not "[E-mail]". */
const CHARACTER_CLASS = /^(?:[A-Za-z\d]-[A-Za-z\d])+[^A-Za-z]*$/;
/** "[React]" or "[User, Post]" as a list in code: names only, with code on both sides. */
const NAMES = /^[\w$]+(?:, ?[\w$]+)*$/;
const CODE_BEFORE = /(?:[(,=:?|&[{]|=>|\breturn)\s*$/;
const CODE_AFTER = /^\s*[),;:\]}]/;
/** After a tag on the same line, as in <p>Address: [Address], Brussels</p>: text, not code. */
const TEXT_OF_TAG = /(?<!=)>[^<>{}]*$/;

const ENTITIES: Record<string, string> = { amp: "&", apos: "'", rsquo: "’", nbsp: " ", euro: "€", pound: "£", yen: "¥" };
const ACCENTS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", cedil: "\u0327" };

/** "Horaires d&#39;ouverture" and "Num&eacute;ro" as the reader sees them. */
function decodeEntities(text: string): string {
  return text
    .replace(/&#(?:x([\da-f]{1,5})|(\d{1,6}));/gi, (_, hex, decimal) => String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal)))
    .replace(/&([a-z])(acute|grave|circ|uml|tilde|cedil);/gi, (_, letter, accent) => (letter + ACCENTS[accent.toLowerCase()]).normalize("NFC"))
    .replace(/&(amp|apos|rsquo|nbsp|euro|pound|yen);/g, (_, name) => ENTITIES[name]);
}

/** Whether brackets in code hold a list of names. In the text of a tag or in a string, they are a label. */
function isList(code: string, start: number, end: number, names: string): boolean {
  const before = code.slice(Math.max(0, start - 200), start).split("\n").at(-1) ?? "";
  const inString = ['"', "'", "`"].some((quote) => before.split(quote).length % 2 === 0);
  if (!NAMES.test(names) || inString || TEXT_OF_TAG.test(before)) return false;
  return CODE_BEFORE.test(code.slice(Math.max(0, start - 20), start)) && CODE_AFTER.test(code.slice(end, end + 20));
}

function countLabels(text: string, kind: "text" | "code"): number {
  let count = 0;
  for (const match of text.matchAll(kind === "code" ? LABEL : PAGE_LABEL)) {
    if (CHARACTER_CLASS.test(match[1])) continue;
    if (kind === "code" && isList(text, match.index, match.index + match[0].length, match[1])) continue;
    count += 1;
  }
  return count;
}

function labelsOf(artifact: BuilderArtifact): number {
  const payload = artifact.payload as { html?: string; markdown?: string; files?: Record<string, string> };
  if (payload.files) return countLabels(decodeEntities(Object.values(payload.files).join("\n")), "code");
  // In a page, what stands between <script> or <style> and its end is code.
  let inCode = false;
  return (payload.html ?? payload.markdown ?? "").split(/(<\/?(?:script|style)\b)/i).reduce((count, part) => {
    if (/^<\/?(?:script|style)$/i.test(part)) {
      inCode = part[1] !== "/";
      return count;
    }
    return count + countLabels(decodeEntities(part), inCode ? "code" : "text");
  }, 0);
}

/**
 * Whether a later pass has fewer labels than the version it improves. It sees only the last message:
 * it cannot know the fact, so the label was filled with a made-up one, or its section was dropped.
 * Only the number counts: a label may be reworded.
 */
export function losesLabels(before: BuilderArtifact, after: BuilderArtifact): boolean {
  return labelsOf(after) < labelsOf(before);
}

/** Where `pattern` (global) is found from `from` on, or -1. */
function indexFrom(text: string, pattern: RegExp, from: number): number {
  pattern.lastIndex = from;
  return pattern.exec(text)?.index ?? -1;
}

/** The texts that a visitor reads, in order. One pass: each character is read once, whatever the page holds. */
function textsOf(artifact: BuilderArtifact): string[] {
  const html = (artifact.payload as { html?: string }).html ?? "";
  const texts: string[] = [];
  const add = (from: number, to: number) => {
    const text = decodeEntities(html.slice(from, to)).replace(/\s+/g, " ").trim();
    if (text) texts.push(text);
  };
  let from = 0;
  while (from < html.length) {
    const open = html.indexOf("<", from);
    if (open < 0) break;
    add(from, open);
    const code = /^<(script|style)\b/i.exec(html.slice(open, open + 8))?.[1].toLowerCase();
    const isComment = html.startsWith("<!--", open);
    // Code and comments hold no text. What never ends runs to the end of the page, as in a browser.
    const last = code ? indexFrom(html, code === "script" ? /<\/script/gi : /<\/style/gi, open) : isComment ? html.indexOf("-->", open) : open;
    const close = last < 0 ? -1 : html.indexOf(">", last);
    if (close < 0) return texts;
    from = close + 1;
  }
  add(from, html.length);
  return texts;
}

/** Runs of texts that differ between two pages, each with what stands in its place. */
function changedRuns(before: string[], after: string[]): { old: string[]; now: string[] }[] {
  const width = after.length + 1;
  const common = new Uint16Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      common[i * width + j] =
        before[i] === after[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  const runs: { old: string[]; now: string[] }[] = [];
  let run = { old: [] as string[], now: [] as string[] };
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      runs.push(run);
      run = { old: [], now: [] };
      i += 1;
      j += 1;
    } else if (j >= after.length || (i < before.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) {
      run.old.push(before[i++]);
    } else {
      run.now.push(after[j++]);
    }
  }
  return [...runs, run];
}

const MAX_TEXTS = 2_000;

/**
 * Whether a changed page fills a label with something the user does not seem to have given. Unlike a
 * later pass of the builder, a change may fill one ("my number is 02 123 45 67") or remove its section.
 * `recent` is what the user wrote since the page was made, `earlier` what came before: a label stands
 * for a fact that was not in `earlier`, so a text taken from there has to be there entirely.
 * Only good for a remark: a fact written in a way given-facts.ts does not know is found too.
 */
export function fillsLabels(before: BuilderArtifact, after: BuilderArtifact, recent: string, earlier = ""): boolean {
  if (!losesLabels(before, after) || asksToInvent(recent)) return false;
  const old = textsOf(before);
  const now = textsOf(after);
  if (old.length > MAX_TEXTS || now.length > MAX_TEXTS) return false;
  const known = new Set(old);
  const said = factsOf(recent);
  const given = new Set([...said.words, ...said.numbers, ...numbersFrom(recent)]);
  const past = factsOf(earlier);
  const everGiven = new Set([...given, ...past.words, ...past.numbers]);
  const everSaid = new Set([...said.all, ...past.all]);
  const daysSaid = [recent, earlier].map(daysOf);
  /** "Dimanche" for "lundi", or "du lundi au samedi" for "en semaine". Days of the old text are no news. */
  const hasOtherDays = (added: string, replaced: string) => {
    const { open } = daysOf(added);
    const known = [...daysSaid, daysOf(replaced)].flatMap(({ open, named }) => [open, named]);
    return open.size > 0 && !known.some((days) => [...open].every((day) => days.has(day)));
  };
  const isMadeUp = (run: { old: string[]; now: string[] }) => {
    if (countLabels(run.now.join("\n"), "text") >= countLabels(run.old.join("\n"), "text")) return false;
    const added = run.now.filter((text) => !known.has(text) && !givesNoFact(text)).join("\n");
    // Stars are a rating.
    if (/[★⭐]/u.test(added) && !/[★⭐]|\b(?:étoiles?|stars?)\b/iu.test(recent)) return true;
    if (hasOtherDays(added, run.old.join("\n"))) return true;
    const facts = factsOf(added.replace(PAGE_LABEL, " "));
    const kept = factsOf(run.old.join("\n").replace(PAGE_LABEL, " "));
    const numbers = facts.numbers.filter((number) => !kept.numbers.includes(number));
    if (numbers.some((number) => !everGiven.has(number))) return true;
    const all = [...new Set([...facts.words.filter((word) => !kept.words.includes(word)), ...numbers])];
    if (all.length === 0) return facts.all.some((word) => !kept.all.includes(word) && !everSaid.has(word));
    if (all.every((fact) => everGiven.has(fact))) return false;
    const count = all.filter((fact) => given.has(fact)).length;
    // A label inside a sentence that was wholly reworded or translated: one given fact is enough.
    if (count > 0 && kept.words.length > 0 && !facts.words.some((word) => kept.words.includes(word))) return false;
    const isSure = numbers.length > 0 || all.some((fact) => fact.startsWith("fact") && given.has(fact));
    return isSure && all.length === 2 ? count === 0 : count * 2 <= all.length;
  };
  // Texts side by side that all changed are compared one by one: a new title says nothing of the number next to it.
  return changedRuns(old, now).some((run) =>
    run.old.length === run.now.length ? run.old.some((text, index) => isMadeUp({ old: [text], now: [run.now[index]] })) : isMadeUp(run),
  );
}

/** A remark about the placeholder of a form field, which is no label, unless it asks for data in its place. */
const FORM_FIELD = /\b(?:inputs?|textarea|attribute)\b|<label/i;
const ASKS_FOR_DATA = /\b(?:actual|real|replace)\b/i;

/** The advice of the critic without the lines about labels: it often asks to put "actual data" in their place. */
export function withoutLabelRemarks(advice: string): string {
  return advice
    .split("\n")
    .filter((line) => countLabels(line, "text") === 0 && (!/placeholder/i.test(line) || (FORM_FIELD.test(line) && !ASKS_FOR_DATA.test(line))))
    .join("\n");
}
