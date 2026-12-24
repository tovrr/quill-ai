// Decides, without a model call, whether a message asks for something the Canvas shows: a page, a
// site or an app, or any text the user explicitly wants in the Canvas. One rule for the server
// (route.ts, which then runs the builder) and the screen (agent/page.tsx).
//
// Everything else stays in the chat: a report, a plan or a table is an answer, not a page. The rule
// reads whole words, in English and French, and wants the verb close to its target: "guide" is not
// "ui", and "a report on how to build a website" is a report.

import type { BuilderArtifactType } from "@/lib/builder/artifacts";

const START = String.raw`(?<![\p{L}\p{N}])`;
const END = String.raw`(?![\p{L}\p{N}])`;
const word = (source: string, flags = "iu") => new RegExp(`${START}(?:${source})${END}`, flags);

const BUILD_VERB = [
  "(?:re)?build|(?:re)?create|(?:re)?make|(?:re)?design|(?:re)?generate|code|develop",
  "cr[ée]e[rz]?|g[ée]n[èeé]re[rz]?|fai[st]|faites|faire|con[çc]oi[st]|concevez|concevoir",
  "construi[st]|construisez|construire|d[ée]veloppe[rz]?|code[rz]|rend[sz]?|rendre",
].join("|");

const WISH = "(?:i|we)(?:\\s+would|['’]d)?\\s+(?:want|need|like)|je\\s+(?:veux|voudrais)|il\\s+me\\s+faut|j['’]ai\\s+besoin";

// "website copy" or "React tutorial" is a text about the target, not the target.
const NOT_A_TEXT_ABOUT = String.raw`(?![\s-]+(?:copy|content|text|names?|ideas?|plan|map|brief|descriptions?|audit|proposal|report|strategy|checklist|tutorial|course|guide|lesson|quiz|store|turner|break|numbers?)${END})`;

const SITE_OR_APP = [
  "(?:landing|home|web|html)[\\s-]?pages?|one[\\s-]page",
  "(?:web[\\s-]?)?sites?|sites?\\s+(?:web|internet|vitrine)",
  "(?:web[\\s-]?)?apps?|applis?|applications?(?:\\s+web)?",
  "dashboards?|tableaux?\\s+de\\s+bord",
  "ui|user\\s+interface|interface\\s+utilisateur|hero\\s+section|components?|composants?",
  "(?:react|vue|nextjs|tailwind)\\s+(?:\\p{L}+\\s+)?(?:projects?|forms?)",
  "pages?\\s+(?:web|html|d['’]accueil|de\\s+vente)",
].join("|");
const NEW_PAGE = "(?:an?|another|new|une|nouvelle)\\s+(?:[\\p{L}-]+\\s+)?page";

const BUILD_TARGET = new RegExp(`${START}(?:${SITE_OR_APP}|${NEW_PAGE})${END}${NOT_A_TEXT_ABOUT}`, "iu");
const WISH_TARGET = new RegExp(`${START}(?:${SITE_OR_APP})${END}${NOT_A_TEXT_ABOUT}`, "iu");

// Between the verb and the target, these words start another subject: "make a list of websites".
const OTHER_SUBJECT = word("about|on|for|of|to|from|how|why|into|sur|pour|comment|du|que|qui|that|which");

// The sentence asks about building, or asks for a text about it.
const ABOUT_BUILDING = new RegExp(
  `^\\W*(?:how|what|why|when|where|which|who|should|is|are|does|did|explain|write|describe|list|summari[sz]e|compare|` +
    `comment|pourquoi|quand|quel(?:le)?s?|combien|qui|est-ce|explique[rz]?|[ée]cri[st]|[ée]crivez|d[ée]cri[st]|r[ée]sume[rz]?|compare[rz]?)${END}` +
    `|${START}(?:how\\s+(?:to|do|can|would|should)|comment)${END}`,
  "iu",
);

const CANVAS_ASK = new RegExp(
  `${START}(?:put|open|show|display|write|make|create|build|draft|move|mets|mettre|mettez|ouvre[rz]?|affiche[rz]?|montre[rz]?|[ée]cri[st]|[ée]crire|[ée]crivez|r[ée]dige[rz]?|cr[ée]e[rz]?|fai[st]|faire)${END}` +
    `(?:(?!${START}(?:how|comment)${END})[^.!?\\n]){0,120}?\\s(?:in|into|on|to|dans|sur|en)\\s+(?:(?:the|a|your|le|un|ton|votre)\\s+)?canvas${END}` +
    `|${START}(?:use|utilise[rz]?)\\s+(?:(?:the|le)\\s+)?canvas${END}`,
  "iu",
);
// The drawing element of a web page, not Nirlo's panel.
const HTML_CANVAS = /<canvas|\bhtml5?\s+canvas\b|\bcanvas\s+(?:api|element|context|2d)\b/i;

// What the "Regenerate …" buttons of the chat send.
const REFINE_ARTIFACT = word("refine\\s+the\\s+current\\s+page\\s+artifact");

const DEFINITE = "(?:the|this|my|its|la|le|les|ce|cet|cette|mon|ma|mes)";
const PAGE_PART = "page|site|website|app|appli|dashboard|component|composant|ui|hero|section|table|tableau|sheet|deck|slides?";
const DOCUMENT_PART = `${PAGE_PART}|doc|docs|document|report|rapport|outline|brief|proposal|plan|presentation|pr[ée]sentation|spreadsheet`;

/** Sentences, with "Next.js" kept in one piece. */
function sentencesOf(text: string): string[] {
  return text
    .slice(0, 4000)
    .replace(/next\.js/gi, "nextjs")
    .split(/[.!?\n]+/);
}

function hasNearTarget(sentence: string, verbs: string, target: RegExp): boolean {
  for (const verb of sentence.matchAll(word(verbs, "giu"))) {
    const rest = sentence.slice(verb.index + verb[0].length);
    const match = target.exec(rest);
    if (!match) continue;
    const between = rest.slice(0, match.index);
    if (between.split(/\s+/).filter(Boolean).length <= 5 && !OTHER_SUBJECT.test(between)) return true;
  }
  return false;
}

/** The user names the Canvas as the place for the answer, whatever the answer is. */
export function asksForCanvas(text: string | null | undefined): boolean {
  return Boolean(text) && CANVAS_ASK.test(text!.slice(0, 4000)) && !HTML_CANVAS.test(text!);
}

/**
 * `openArtifact`: the creation this chat already works on. "Make the table wider" then changes it,
 * where the same words in a chat without one get a plain answer.
 */
export function detectBuildIntent(text: string | null | undefined, openArtifact?: BuilderArtifactType): boolean {
  if (!text) return false;
  if (asksForCanvas(text) || REFINE_ARTIFACT.test(text)) return true;

  const openPart = openArtifact
    ? word(`${DEFINITE}\\s+(?:[\\p{L}-]+\\s+)?(?:${openArtifact === "document" ? DOCUMENT_PART : PAGE_PART})`)
    : null;

  return sentencesOf(text).some((sentence) => {
    if (ABOUT_BUILDING.test(sentence)) return false;
    return (
      hasNearTarget(sentence, BUILD_VERB, BUILD_TARGET) ||
      hasNearTarget(sentence, WISH, WISH_TARGET) ||
      (openPart !== null && hasNearTarget(sentence, BUILD_VERB, openPart))
    );
  });
}
