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
  "cr[ée]e[srz]?|g[ée]n[èeé]re[srz]?|fai[st]|faites|faire|fass(?:es|iez)|con[çc]oi[st]|concevez|concevoir",
  "construi[st]|construisez|construire|d[ée]veloppe[rz]?|code[rz]|rend[sz]?|rendre",
].join("|");

const WISH = "(?:i|we)\\s+(?:want|need)|(?:i|we)(?:\\s+would|['’]d)\\s+(?:want|need|like)|je\\s+(?:veux|voudrais)|il\\s+me\\s+faut|j['’]ai\\s+besoin\\s+d['’]une?";

// "website copy" or "React tutorial" is a text about the target, not the target.
const NOT_A_TEXT_ABOUT = String.raw`(?![\s-]+(?:copy|content|text|names?|titles?|ideas?|plan|map|brief|descriptions?|audit|reviews?|summary|analysis|comparison|proposal|report|letters?|emails?|essays?|articles?|posts?|policy|strategy|checklist|tutorial|course|guide|lesson|quiz|store|turner|break|numbers?)${END})`;

const FRAMEWORK = "react|vue|nextjs|tailwind";
const UI_ELEMENT =
  "forms?|formulaires?|tables?|tableaux?|buttons?|boutons?|nav\\s?bars?|menus?|headers?|footers?|sidebars?|modals?|dialogs?|" +
  "cards?|cartes?|carousels?|carrousels?|sliders?|calendars?|calendriers?|grids?|grilles?|galler(?:y|ies)|galeries?|layouts?|" +
  "widgets?|sections?|counters?|compteurs?|calculators?|calculatrices?|games?|jeux?";

const SITE_OR_APP = [
  "(?:landing|home|web|html)[\\s-]?pages?",
  "(?:web[\\s-]?)?sites?|sites?\\s+(?:web|internet|vitrine)",
  "(?:web[\\s-]?)?apps?|applis?",
  // Not "an application of the theorem".
  "applications?(?!\\s+(?:of|du|des|de\\s+l|concr[èe]te|pratique|num[ée]rique))",
  "dashboards?|tableaux?\\s+de\\s+bord",
  "ui|user\\s+interface|interface\\s+utilisateur|hero\\s+section|components?|composants?",
  `(?:${FRAMEWORK})\\s+(?:\\p{L}+\\s+)?(?:projects?|${UI_ELEMENT})`,
  "pages?\\s+(?:web|html|d['’]accueil|de\\s+vente)",
].join("|");
const NEW_PAGE = "(?:an?|another|new|une|nouvelle)\\s+(?:[\\p{L}-]+\\s+)?page";

// "a one-page summary" is what the "Create a page" button of the home screen writes.
const BUILD_TARGET = new RegExp(
  `${START}(?:(?:${SITE_OR_APP}|${NEW_PAGE})${END}${NOT_A_TEXT_ABOUT}|one[\\s-]page${END})`,
  "iu",
);
const WISH_TARGET = new RegExp(`${START}(?:${SITE_OR_APP})${END}${NOT_A_TEXT_ABOUT}`, "iu");

/** "a login form in React": the framework comes after the element. */
const ELEMENT_IN_FRAMEWORK = new RegExp(
  `${START}(?:${UI_ELEMENT})${END}[^,;:]{0,40}?\\s(?:in|with|using|en|avec)\\s+(?:${FRAMEWORK}|html|css|jsx|tsx)${END}`,
  "iu",
);

// Between the verb and the target, these words start another subject: "make a list of websites",
// "I need help with my website", "make sure the app works".
const OTHER_WORDS =
  "about|between|among|entre|parmi|on|for|of|to|from|with|how|why|into|sure|sur|pour|comment|de|des|du|avec|que|qui|that|which|d['’]\\p{L}+";
const OTHER_SUBJECT = word(OTHER_WORDS);
// A wish names something new: "I need a website", not "I want the app to be faster".
const WISH_OTHER_SUBJECT = word(
  `${OTHER_WORDS}|the|this|that|my|your|our|their|le|la|les|ce|cet|cette|mon|ma|mes|ton|ta|votre|notre|leur`,
);

// The sentence asks a question, or asks for a text.
const ABOUT_BUILDING = new RegExp(
  `^\\W*(?:how|what|why|when|where|which|who|should|is|are|does|did|explain|write|describe|list|summari[sz]e|compare|` +
    `comment|pourquoi|quand|quel(?:le)?s?|combien|qui|est-ce|explique[rz]?|[ée]cri[st]|[ée]crivez|d[ée]cri[st]|r[ée]sume[rz]?|compare[rz]?)${END}`,
  "iu",
);
// Before the verb, these words make it something other than an order: "tips on how to build a
// website", "I build websites", "j'ai fait un site", "don't create a page".
const NOT_AN_ORDER = new RegExp(
  `${START}(?:how\\s+(?:to|do|can|would|should)|comment)${END}` +
    `|${START}(?:i|we|they|who|that|which|je|qui|il|elle|on|nous|ils|elles)\\s+$` +
    `|(?:${START}|['’])(?:ai|as|a|avons|avez|ont|avait|avais)\\s+(?:\\p{L}+\\s+)?$` +
    `|${START}(?:don['’]?t|do\\s+not|never|ne|jamais)\\s+(?:\\p{L}+\\s+)?$`,
  "iu",
);

const CANVAS_VERB = word(
  "put|open|show|display|write|make|create|build|draft|move|mets|mettre|mettez|ouvre[rz]?|affiche[rz]?|montre[rz]?|" +
    "[ée]cri[st]|[ée]crire|[ée]crivez|r[ée]dige[rz]?|cr[ée]e[rz]?|fai[st]|faire|use|utilise[rz]?",
  "giu",
);
// "in canvas" or "on the canvas", not "an oil painting on canvas".
const THE_CANVAS = "(?:the|your|le|ton|votre)\\s+canvas";
const CANVAS_PLACE = new RegExp(
  `^(?:(?!${START}(?:how|comment)${END})[^.!?\\n]){0,120}?\\s(?:(?:in|into|dans|en)\\s+(?:canvas|${THE_CANVAS})|(?:on|to|onto|sur)\\s+${THE_CANVAS})${END}`,
  "iu",
);
const CANVAS_USED = new RegExp(`^\\s+(?:canvas|${THE_CANVAS})${END}`, "iu");
/** "Don't put", "ne mets pas", and "put it in the chat, not in the canvas". */
const NEGATION_BEFORE = new RegExp(`${START}(?:don['’]?t|do\\s+not|never|not|ne|jamais)\\s+(?:\\p{L}+\\s+)?$`, "iu");
const NEGATION_AFTER = new RegExp(
  `^(?:-\\p{L}+)*\\s+(?:pas|plus|jamais|not)${END}|${START}(?:not|pas)\\s+(?:in|into|on|to|dans|en|sur)\\s+(?:canvas|${THE_CANVAS})$`,
  "iu",
);
// The drawing element of a web page, not Nirlo's panel.
const HTML_CANVAS =
  /<canvas|\bhtml5?\s+canvas\b|\bcanvas\s+(?:api|element|context|2d)\b|\bcanvas\s+(?:to|for|pour)\s+(?:draw|render|animat|dessin)/i;

// What the "Regenerate …" buttons of the chat send.
const REFINE_ARTIFACT = word("refine\\s+the\\s+current\\s+page\\s+artifact");

// Changes to a creation that is already open.
const EDIT_VERB =
  `${BUILD_VERB}|change|update|modify|edit|replace|remove|delete|move|fix|improve|increase|reduce|cent(?:er|re)|align|translate|` +
  "change[rz]?|modifie[rz]?|remplace[rz]?|supprime[rz]?|enl[èe]ve[rz]?|retire[rz]?|d[ée]place[rz]?|corrige[rz]?|am[ée]liore[rz]?|" +
  "agrandi[srt]?|r[ée]dui[st]|r[ée]duire|tradui[st]|traduire|mets|mettre|mettez";
const ADD_VERB = "add|insert|ajoute[rz]?|ins[èe]re[rz]?";
const DEFINITE = "(?:(?:the|this|my|its|la|le|les|ce|cet|cette|mon|ma|mes)\\s+|l['’])";
const PAGE_PART =
  `page|site|website|app|appli|dashboard|component|composant|ui|hero|sheet|deck|slides?|${UI_ELEMENT}|` +
  "navigation|title|titre|heading|colou?rs?|couleurs?|fonts?|police|background|fond|logo|links?|liens?|images?|spacing|animations?";
const DOCUMENT_PART =
  "doc|docs|document|report|rapport|outline|brief|proposal|plan|presentation|pr[ée]sentation|spreadsheet|sheet|deck|slides?|" +
  "tables?|tableaux?|sections?|title|titre|heading|introduction|conclusion|paragraphs?|paragraphes?|lists?|listes?";

/** Sentences, with "Next.js" kept in one piece. */
function sentencesOf(text: string): string[] {
  return text
    .slice(0, 4000)
    .replace(/next\.js/gi, "nextjs")
    .split(/[.!?\n]+/);
}

function hasNearTarget(sentence: string, verbs: string, target: RegExp, notBetween = OTHER_SUBJECT): boolean {
  for (const verb of sentence.matchAll(word(verbs, "giu"))) {
    if (NOT_AN_ORDER.test(sentence.slice(0, verb.index))) continue;
    const rest = sentence.slice(verb.index + verb[0].length);
    const match = target.exec(rest);
    if (!match) continue;
    const between = rest.slice(0, match.index);
    if (between.split(/\s+/).filter(Boolean).length <= 5 && !notBetween.test(between)) return true;
  }
  return false;
}

/** The user names the Canvas as the place for the answer, whatever the answer is. */
export function asksForCanvas(text: string | null | undefined): boolean {
  if (!text || HTML_CANVAS.test(text)) return false;
  const sample = text.slice(0, 4000);
  for (const verb of sample.matchAll(CANVAS_VERB)) {
    const rest = sample.slice(verb.index + verb[0].length);
    const place = (/^(?:use|utilise)/i.test(verb[0]) ? CANVAS_USED : CANVAS_PLACE).exec(rest);
    if (place && !NEGATION_BEFORE.test(sample.slice(0, verb.index)) && !NEGATION_AFTER.test(place[0])) return true;
  }
  return false;
}

/**
 * `openArtifact`: the creation this chat already works on. "Make the table wider" then changes it,
 * where the same words in a chat without one get a plain answer.
 */
export function detectBuildIntent(text: string | null | undefined, openArtifact?: BuilderArtifactType): boolean {
  if (!text) return false;
  if (asksForCanvas(text) || REFINE_ARTIFACT.test(text)) return true;

  const part = openArtifact === "document" ? DOCUMENT_PART : PAGE_PART;
  const openPart = openArtifact ? word(`${DEFINITE}(?:[\\p{L}-]+\\s+)?(?:${part})`) : null;
  const newPart = openArtifact ? word(part) : null;

  return sentencesOf(text).some((sentence) => {
    if (ABOUT_BUILDING.test(sentence)) return false;
    return (
      hasNearTarget(sentence, BUILD_VERB, BUILD_TARGET) ||
      hasNearTarget(sentence, BUILD_VERB, ELEMENT_IN_FRAMEWORK) ||
      hasNearTarget(sentence, WISH, WISH_TARGET, WISH_OTHER_SUBJECT) ||
      (openPart !== null && hasNearTarget(sentence, EDIT_VERB, openPart)) ||
      (newPart !== null && hasNearTarget(sentence, ADD_VERB, newPart))
    );
  });
}
