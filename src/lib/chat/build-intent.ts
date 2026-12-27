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
// "I want my own website" is a wish for a site; in "I'd like to know what my website lacks" or
// "je veux améliorer mon site", the site is not the first thing wished for.
const POINTED = "the|this|that|my|your|our|their|le|la|les|ce|cet|cette|mon|ma|mes|ton|ta|votre|notre|leur";
const WISH_OTHER_SUBJECT = new RegExp(
  `${START}(?:${OTHER_WORDS})${END}|^\\s*[\\p{L}'’-]+\\s(?:.*\\s)?(?:${POINTED})\\s`,
  "iu",
);
/** "I want the app to be faster", "I need my website fixed": about a site that exists. */
const POINTED_START = new RegExp(`^\\s*(?:${POINTED})\\s`, "iu");
const STATE_AFTER = new RegExp(
  `^(?:\\s+(?:web|internet))?\\s+(?:to\\s+(?:be|have|load|look|feel|work|run|open|start|stop|show|use|get|rank|appear|stay|support)|` +
    `more|less|faster|better|back|plus|moins|(?!red)\\p{L}{2,}ed)${END}`,
  "iu",
);

// The sentence asks a question, or asks for a text.
const ABOUT_BUILDING = new RegExp(
  `^\\W*(?:how|what|why|when|where|which|who|should|is|are|does|did|explain|write|describe|list|summari[sz]e|compare|` +
    `comment|pourquoi|quand|quel(?:le)?s?|combien|qui|est-ce|explique[rz]?|[ée]cri[st]|[ée]crivez|d[ée]cri[st]|r[ée]sume[rz]?|compare[rz]?)${END}`,
  "iu",
);
// Before the verb, these words make it something other than an order: "tips on how to build a
// website", "I build websites", "j'ai fait un site", "don't create a page".
// "Can we build a website?" and "pourrait-on créer un site ?" are polite orders.
const MODAL = "can|could|shall|may|peux|puis|pourrais|peut|pourrait|pouvons|pourrions";
const NOT_AN_ORDER = new RegExp(
  `${START}(?:how\\s+(?:to|do|can|would|should)|comment)${END}` +
    `|${START}(?<!${START}(?:${MODAL})[\\s-]+)(?:i|we|they|who|that|which|je|qui|il|elle|on|nous|ils|elles)\\s+$` +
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
/**
 * A negation before the word "canvas", in the same sentence, is a refusal: "I don't want this in the
 * canvas", "sans utiliser le canvas", "in the chat, not in the canvas". Not "a report that is not
 * too long", "not in the chat", nor "a poem without rhymes".
 */
const REFUSAL = new RegExp(
  `${START}(?:(?:do|does|did|would|should|could|ca|wo)n['’]?t|cannot|never|not|ne|jamais|pas)${END}` +
    `(?!\\s+(?:too|very|only|just|trop|tr[èe]s|seulement|(?:in|dans)\\s+(?:the|le)\\s+chat)${END})` +
    `|${START}n['’]\\p{L}` +
    `|${START}(?:without|sans)\\s+(?:\\p{L}+ing|\\p{L}+(?:er|ir)|mettre|[ée]crire|the|le|canvas)${END}`,
  "iu",
);
const NOT_AFTER_VERB = new RegExp(`^(?:-\\p{L}+)*\\s+(?:pas|plus|jamais|not)${END}`, "iu");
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

/**
 * "The preview is blank", "ça ne marche pas": said while a page or an app is open, it asks for a
 * repair. The chat would only ask the user for code that Nirlo wrote itself.
 */
const DEFECT =
  "needs?\\s+(?:more\\s+|some\\s+)?work|blank|empty|broken|crash(?:e[sd])?|bugs?|bugg(?:y|[ée]e?s?)|" +
  "(?:(?:is|are|does|do)n['’]?t|(?:is|are|does|do)\\s+not)\\s+(?:work|load|show|display|render|appear|open)(?:ing)?|" +
  "shows?\\s+nothing|nothing\\s+(?:shows?|appears?|displays?|loads?|works?)|" +
  "blanc(?:he)?s?|vides?|cass[ée]e?s?|(?:affiche|montre)\\s+rien|rien\\s+ne\\s+(?:s['’]affiche|marche|fonctionne)|" +
  "(?:marche|fonctionne|charge|affiche|ouvre)(?:nt)?\\s+(?:pas|plus)";
const HAS_DEFECT = word(DEFECT);
const DEFECT_SUBJECT = word(`preview|aper[çc]u|canvas|screen|[ée]cran|${PAGE_PART}`);
/** "It's blank": a pronoun counts only as the subject of the sentence, right before the defect. */
const IT_HAS_DEFECT = new RegExp(
  `^\\W*(?:(?:it|this|that)(?:\\s+(?:is|looks)|['’]s)?|(?:c['’]est|(?:[çc]a|cela|il|elle)(?:\\s+(?:est|ne|n['’]))?))\\s*(?:(?:still|all|just|encore|toujours|tout|toute|s['’])\\s*)?(?:${DEFECT})${END}`,
  "iu",
);
const WHY = word("why|pourquoi");

function reportsDefect(sentence: string): boolean {
  if (ABOUT_BUILDING.test(sentence) && !WHY.test(sentence)) return false;
  return IT_HAS_DEFECT.test(sentence) || (HAS_DEFECT.test(sentence) && DEFECT_SUBJECT.test(sentence));
}

/** Sent by a button of the chat, not typed: there is nothing to guess. */
export function isRefineRequest(text: string): boolean {
  return REFINE_ARTIFACT.test(text);
}

/** Sentences, with "Next.js" kept in one piece. */
function sentencesOf(text: string): string[] {
  return text
    .slice(0, 4000)
    .replace(/next\.js/gi, "nextjs")
    .split(/[.!?\n]+/);
}

function hasNearTarget(sentence: string, verbs: string, target: RegExp, notBetween = OTHER_SUBJECT, notAfter?: RegExp): boolean {
  for (const verb of sentence.matchAll(word(verbs, "giu"))) {
    if (NOT_AN_ORDER.test(sentence.slice(0, verb.index))) continue;
    const rest = sentence.slice(verb.index + verb[0].length);
    const match = target.exec(rest);
    if (!match) continue;
    const between = rest.slice(0, match.index);
    if (notAfter?.test(rest.slice(match.index + match[0].length)) && POINTED_START.test(between)) continue;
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
    if (!place || NOT_AFTER_VERB.test(place[0])) continue;
    const before = sample.slice(0, verb.index).split(/[.!?\n]/).at(-1);
    if (!REFUSAL.test(`${before}${verb[0]}${place[0]}`)) return true;
  }
  return false;
}

/**
 * `openArtifact`: the creation this chat already works on. "Make the table wider" then changes it,
 * where the same words in a chat without one get a plain answer.
 */
export function detectBuildIntent(text: string | null | undefined, openArtifact?: BuilderArtifactType): boolean {
  if (!text) return false;
  if (asksForCanvas(text) || isRefineRequest(text)) return true;

  const part = openArtifact === "document" ? DOCUMENT_PART : PAGE_PART;
  const openPart = openArtifact ? word(`${DEFINITE}(?:[\\p{L}-]+\\s+)?(?:${part})`) : null;
  const newPart = openArtifact ? word(part) : null;

  return sentencesOf(text).some((sentence) => {
    if (openArtifact && openArtifact !== "document" && reportsDefect(sentence)) return true;
    if (ABOUT_BUILDING.test(sentence)) return false;
    return (
      hasNearTarget(sentence, BUILD_VERB, BUILD_TARGET) ||
      hasNearTarget(sentence, BUILD_VERB, ELEMENT_IN_FRAMEWORK) ||
      hasNearTarget(sentence, WISH, WISH_TARGET, WISH_OTHER_SUBJECT, STATE_AFTER) ||
      (openPart !== null && hasNearTarget(sentence, EDIT_VERB, openPart)) ||
      (newPart !== null && hasNearTarget(sentence, ADD_VERB, newPart))
    );
  });
}
