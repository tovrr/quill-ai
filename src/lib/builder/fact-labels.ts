import type { BuilderArtifact } from "@/lib/builder/artifacts";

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

/** The texts that a visitor reads, in order. */
function textsOf(artifact: BuilderArtifact): string[] {
  const html = (artifact.payload as { html?: string }).html ?? "";
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "<>")
    .split(/<[^>]*>/)
    .map((text) => decodeEntities(text).replace(/\s+/g, " ").trim())
    .filter(Boolean);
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

const MAX_TEXTS = 3_000;
const wordsOf = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/\p{L}{3,}|\d+/gu) ?? [];
/** "09:00" and "9 h" give the same hour. */
const numbersOf = (text: string) => (text.match(/\d+/g) ?? []).map(Number).filter((number) => number > 0);

/**
 * Whether a changed page fills a label with something the user does not seem to have given. Unlike a
 * later pass of the builder, a change may fill one ("my number is 02 123 45 67") or remove its section.
 * Found: a number that is neither in the page nor in the user's messages, or a text that takes no
 * word from them. Only good for a remark: a fact written another way is found too.
 */
export function fillsLabels(before: BuilderArtifact, after: BuilderArtifact, userText: string): boolean {
  if (!losesLabels(before, after)) return false;
  const old = textsOf(before);
  const now = textsOf(after);
  if (old.length > MAX_TEXTS || now.length > MAX_TEXTS) return false;
  const known = new Set(old);
  const given = new Set(wordsOf(userText));
  const digits = userText.replace(/\D/g, "");
  const numbers = new Set(numbersOf(`${old.join(" ")} ${userText}`));
  return changedRuns(old, now).some((run) => {
    if (countLabels(run.now.join("\n"), "text") >= countLabels(run.old.join("\n"), "text")) return false;
    const added = run.now.filter((text) => !known.has(text)).join(" ");
    if (!added) return false;
    if (numbersOf(added).some((number) => !numbers.has(number) && !digits.includes(String(number)))) return true;
    return !wordsOf(added).some((word) => given.has(word) || (/^\d+$/.test(word) && digits.includes(word)));
  });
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
