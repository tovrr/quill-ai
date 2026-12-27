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
  `(?:${FRAMEWORK})\\s+(?:[\\p{L}-]+\\s+){0,2}pages?`,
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
const DEFECT_STATE =
  "needs?\\s+(?:more\\s+|some\\s+)?work|blank|empty(?!\\s+space)|broken|crash(?:e[sd])?|bugs?(?!\\s+(?:plus|pas))|bugg(?:y|[ée]e?s?)|blanc(?:he)?s?|vides?|cass[ée]e?s?|" +
  "errors?|erreurs?|white\\s+screen";
// Something that does not happen: the negation is part of the defect.
const FAILS_TO = "(?:work|load|show|display|render|appear|open|start|submit|respond|scroll)(?:s|t?ing|ed)?";
const FAILS_FR = "(?:marche|fonctionne|charge|affiche|ouvre|appara[iî]t|d[ée]marre)(?:nt)?";
// "Not showing errors anymore", "n'affiche plus d'erreur": good news.
const NOT_A_FAULT =
  "(?!\\s+(?:(?:any|an?|the|une?|la|des|de)\\s+|d['’])?(?:errors?|erreurs?|bugs?|(?:blank|empty|white)\\s|(?:page|[ée]cran)\\s+(?:blanc|vide)))";
const NOTHING_HAPPENS =
  "nothing\\s+(?:is\\s+)?(?:show|appear|display|load|work|happen|open)(?:s|ing|ed)?(?!\\s+(?:better|like|as))|(?:see|shows?|displays?)\\s+nothing|" +
  `(?:can['’]?t|cannot|don['’]?t|do\\s+not)\\s+see\\s+anything(?!\\s+(?:wrong|bad|broken|missing|else))|rien\\s+(?:ne\\s+)?(?:s['’]|se\\s+)?(?:${FAILS_FR}|passe)(?!\\s+mieux)|(?:vois|voit)\\s+rien|` +
  "bugs?\\s+(?:is|are|est|sont)\\s+(?:still|toujours|encore)\\s+(?:there|l[àa])|not\\s+(?:been\\s+)?fixed|isn['’]?t\\s+fixed|pas\\s+(?:[ée]t[ée]\\s+)?(?:corrig|r[ée]par)[ée]e?s?";
const FAILURE =
  `${NOTHING_HAPPENS}|(?:(?:is|are|was|does|do|did|wo|ca|could)n['’]?t|not|cannot|never|no\\s+longer|stopped)\\s+` +
  `(?:(?:even|really|properly|correctly)\\s+)?${FAILS_TO}${NOT_A_FAULT}|do(?:es)?\\s+nothing|(?:fait|font)\\s+rien|(?:${FAILS_FR}|montre(?:nt)?)\\s+rien|${FAILS_FR}\\s+(?:toujours\\s+|m[êe]me\\s+|vraiment\\s+)?pas(?!\\s+mal)${NOT_A_FAULT}|` +
  // "Ça marche plus" is a failure, "ça marche plus vite" is good news.
  `n(?:e\\s+|['’])(?:s['’]|se\\s+)?${FAILS_FR}\\s+plus${NOT_A_FAULT}|${FAILS_FR}\\s+plus(?=\\s*$|\\s+du\\s+tout)`;
const STATE = word(DEFECT_STATE, "giu");
const HAS_FAILURE = word(FAILURE);
/** "No longer broken", "not blank anymore", "no bugs", "n'est plus vide", "pas de bug": good news. */
const DENIED = new RegExp(
  `(?:${START}(?:(?:is|are|was|does|do|did)n['’]?t|not|never|no\\s+longer|nothing|rien)(?!\\s+(?:only|just|want))(?:\\s+[\\p{L}'’]+){0,3}` +
    `|${START}(?:do\\s+not|don['’]?t)\\s+think(?:\\s+[\\p{L}'’]+){0,5}` +
    `|${START}(?:(?<!(?:veux|voulais)\\s+)pas(?!\\s+(?:que|seulement))|(?<!(?:en|de)\\s+)plus)(?:\\s+[\\p{L}'’]+){0,2}` +
    `|${START}(?:no|without|zero|sans|aucune?)(?:\\s+(?:more|any|visible|known|single|autre))?)\\s+(?:d['’])?$`,
  "iu",
);
/** "The bug is fixed", "it works now": this part of the sentence reports nothing. */
const WORKS = "(?:works?|loads?|opens?|shows?\\s+up|displays?|appears?)";
const WORKS_FR = "(?:marche|fonctionne|charge|s['’]affiche|s['’]ouvre)(?:nt)?";
const SOLVED = word(
  "(?:is|(?:it|that)['’]s|are|got|been|was|now)\\s+(?:now\\s+)?(?:fixed|solved|resolved|repaired|gone)|(?:ha(?:s|ve)\\s+)?disappeared|(?:a|ont)\\s+disparu|" +
    `${WORKS}\\s+(?:fine\\s+|again\\s+|well\\s+)?now|now\\s+(?:(?:it|they|everything|the\\s+[\\p{L}]+)\\s+)?${WORKS}|${WORKS}\\s+again|` +
    "(?:est|sont|[ée]t[ée])\\s+(?:corrig|r[ée]gl|r[ée]par)[ée]e?s?|" +
    `${WORKS_FR}\\s+(?:bien\\s+)?(?:maintenant|[àa]\\s+nouveau)|maintenant\\s+(?:[çc]a|tout|il|elle|(?:la|le|les)\\s+[\\p{L}]+)\\s+${WORKS_FR}(?!\\s+(?:pas|plus))`,
);
/** "It was blank but it works now": the past defect is gone. */
const IN_THE_PAST = word("was|were|had|used\\s+to|[ée]tai(?:t|ent)|avai(?:t|ent)");
const NEW_SUBJECT = "(?=(?:the|it|my|this|now|la|le|les|mon|ma|[çc]a|il|elle|maintenant)\\s)";
const CLAUSE_END = new RegExp(
  `[,;:]|${START}(?:but|however|although|though|since|because|while|mais|cependant|depuis\\s+que|parce\\s+que|alors\\s+que)${END}|${START}(?:and|et)\\s+${NEW_SUBJECT}`,
  "iu",
);
const DEFECT_SUBJECT = word(`preview|aper[çc]u|canvas|screen|[ée]cran|${PAGE_PART}`);
/** A file or a machine of the user, not the creation. */
const OTHER_THING = word(
  "excel|google\\s+sheets?|word\\s+(?:doc(?:ument)?|file)|fichier\\s+word|printers?|prints?|imprimantes?|imprime|" +
    "(?:in|dans)\\s+(?:\\p{L}+\\s+)?(?:books?|novels?|chapters?|livres?|romans?|chapitres?)",
);
/** "It's blank", "still not working", "nothing works": the creation is what the message is about. */
const ABOUT_IT = new RegExp(
  `^\\W*(?:(?:and|et|now|still|also|maintenant|toujours|encore|aussi)\\s+)*` +
    `(?:(?:(?:its?|this|that|everything)(?:\\s+(?:is|are|looks|was|does|will|just)|['’]s)?|(?:c['’]est|(?:[çc]a|cela|il|elle|tout)(?:\\s+(?:est|ne|n['’]))?))\\s*)?` +
    `(?:(?:there(?:\\s+(?:is|are)|['’]s)|i\\s+(?:have|get|see)|il\\s+y\\s+a|j['’]ai)\\s+(?:still\\s+|encore\\s+)?(?:an?|some|many|une?|des|plusieurs)\\s+)?` +
    `(?:(?:still|all|just|completely|encore|toujours|tout|toute|s['’]|se)\\s*)*$`,
  "iu",
);
const PRONOUN = /^\W*(?:(?:and|et|now|still|maintenant|toujours|encore)\s+)*(?:its?|this|that|everything|c['’]est|[çc]a|cela|il|elle|tout)(?![\p{L}\p{N}])/iu;
/** "Why is it blank?" and "when I click, nothing happens" tell a problem; "how do I …" does not. */
const TELLS = /(?<![\p{L}\p{N}])(?:why|pourquoi)(?![\p{L}\p{N}])|^\W*(?:when|quand)\s+(?:i|the|je|on|la|le|les)\s/iu;
const REFUSED_ORDER = /^\W*(?:please\s+)?(?:do\s+not|don['’]?t)\s+(?!work|load|start)/iu;

function clauseReportsDefect(clause: string): boolean {
  if (OTHER_THING.test(clause)) return false;
  // Nothing else but the defect: "still blank", "blank again".
  const isAll = (after: string) => /^\W*(?:(?:again|too|everywhere|encore|partout|[àa]\s+nouveau)\W*)?$/iu.test(after);
  const isAbout = (before: string, after: string) => {
    if (DEFECT_SUBJECT.test(clause)) return true;
    // Without a subject at all, "still blank" is the whole clause; "empty the bin" is not a report.
    return ABOUT_IT.test(before) && (PRONOUN.test(before) || isAll(after));
  };

  const failure = HAS_FAILURE.exec(clause);
  if (failure && !REFUSED_ORDER.test(clause)) {
    const before = clause.slice(0, failure.index);
    if (word(NOTHING_HAPPENS).test(failure[0]) || isAbout(before, clause.slice(failure.index + failure[0].length))) return true;
  }
  return [...clause.matchAll(STATE)].some((state) => {
    const before = clause.slice(0, state.index);
    return !DENIED.test(before) && isAbout(before, clause.slice(state.index + state[0].length));
  });
}

function reportsDefect(sentence: string): boolean {
  if (ABOUT_BUILDING.test(sentence) && !TELLS.test(sentence)) return false;
  const clauses = sentence.split(CLAUSE_END);
  const isSolved = clauses.some((clause) => SOLVED.test(clause));
  return clauses.some((clause) => !SOLVED.test(clause) && !(isSolved && IN_THE_PAST.test(clause)) && clauseReportsDefect(clause));
}

/** "Fix it", "please", "thanks": says nothing of what to build. */
const NO_SUBJECT =
  /^\W*(?:(?:hello|hi|hey|ok(?:ay)?|bonjour|salut|please|thanks|thank you|sorry|help|merci|stp|svp|s['’]il (?:te|vous) pla[iî]t|(?:can|could) you|peux-tu|pouvez-vous|(?:fix|repair|correct)(?: (?:it|this|that))?|(?:corrige|r[ée]pare)[rz]?(?:[ -](?:la|le|[çc]a))?)\b\W*)*$/iu;
const REPORT_START = new RegExp(
  `^\\W*(?:${POINTED}|its?|there|everything|nothing|still|now|i|we|when|why|c['’]est|[çc]a|cela|il|elle|tout|rien|toujours|encore|je|j['’]\\p{L}+|on|quand|pourquoi)${END}`,
  "iu",
);
const ASKS_FOR_ONE = /\b(?:make|create|build|do|write|design|generate|want|need|crée[rz]?|cr[ée]er|fai[st]|faire|écris|veux|voudrais)\s+(?:me\s+|moi\s+)?(?:an?|une?)\s/iu;

/** "Make a snake game", "Je veux un portfolio": asks for something new, whatever it is. */
export function asksForOne(text: string): boolean {
  return ASKS_FOR_ONE.test(text.slice(0, 4000));
}

const HAS_VERB = word("is|are|was|looks?|seems?|remains?|stays?|est|sont|reste(?:nt)?|semble(?:nt)?");
const DEFECT_SUBJECTS = word(`preview|aper[çc]u|canvas|screen|[ée]cran|${PAGE_PART}`, "giu");
const ENDS_WITH_STATE = new RegExp(`${START}(?:${DEFECT_STATE})\\W*$`, "iu");
const REPORT_FILLER = word(
  "an?|the|une?|la|les?|des?|d['’]|again|still|just|only|all|completely|totally|here|too|every|time|always|now|" +
    "getting|got|get|seeing|see|have|having|shows?|encore|toujours|juste|tout|toute|ici|lots?|some|many|plusieurs",
  "giu",
);

/** "Snake game with an empty screen": the defect is a detail of the thing asked for. */
function describesSomething(clause: string): boolean {
  const thing = /^(.+?)\s(?:with|where|whose|for|about|that|avec|où|dont|pour|sur|qui)\s/iu.exec(clause)?.[1];
  if (thing !== undefined && !REPORT_START.test(thing) && !reportsDefect(thing)) return true;
  // "Blank page" and "Dentist page blank" say what is wrong; "Bug tracker page" and "Blank page template" name a thing.
  if (REPORT_START.test(clause) || HAS_VERB.test(clause) || HAS_FAILURE.test(clause) || ENDS_WITH_STATE.test(clause)) return false;
  const name = clause.split(/\s(?:on|in|of|after|when|since|with|and|sur|dans|apr[èe]s|quand|depuis|avec|et)\s/iu)[0];
  return /[\p{L}\p{N}]/u.test(name.replace(STATE, " ").replace(DEFECT_SUBJECTS, " ").replace(REPORT_FILLER, " "));
}

function isOnlyReport(sentence: string): boolean {
  if (AGAIN.test(sentence)) return true;
  if (!reportsDefect(sentence)) return false;
  return sentence
    .split(CLAUSE_END)
    .filter((clause) => /\p{L}/u.test(clause) && !NO_SUBJECT.test(clause))
    .every((clause) => (AGAIN.test(clause) || SOLVED.test(clause) || REPORT_START.test(clause) || reportsDefect(clause)) && !describesSomething(clause));
}

/** A longer message most likely says something of its own. */
const MAX_REPORT_LENGTH = 160;

/**
 * "Build it again" or "the page is blank": a short message, all of it about a creation of this chat,
 * without saying what it is. "Make a snake game. My old one is broken" is not. In doubt it is not:
 * a message on its own is better than the wrong request beside it.
 */
export function isAboutLastBuild(text: string): boolean {
  if (text.trim().length > MAX_REPORT_LENGTH) return false;
  if (AGAIN.test(text)) return true;
  if (asksForOne(text)) return false;
  const sentences = sentencesOf(text).filter((sentence) => !NO_SUBJECT.test(sentence));
  return sentences.length > 0 && sentences.every(isOnlyReport);
}

/** Sent by a button of the chat, not typed: there is nothing to guess. */
export function isRefineRequest(text: string): boolean {
  return REFINE_ARTIFACT.test(text);
}

/** "Build it again", "try again", "refais-la": the whole message, about the creation of this chat. */
const AGAIN = new RegExp(
  "^\\W*(?:(?:please|ok(?:ay)?|now|can you|could you|peux-tu|pouvez-vous|stp)\\W+)*" +
    "(?:(?:(?:re)?(?:build|make|create|generate|do)|try)(?:\\s+(?:it|this|that|the\\s+(?:page|app|project|site)))?\\s+(?:again|once\\s+more)|" +
    "re(?:build|make|create|generate|do)\\s+(?:it|this|that|the\\s+(?:page|app|project|site))|" +
    "(?:refai[st]|refaire|recommence[rz]?|reconstrui[st]|r[ée]essa(?:ie|ye[rz]?)|r[ée]g[ée]n[èeé]re[rz]?)(?:[\\s-]+(?:la|le|[çc]a|tout|(?:la|le|l['’])\\s*(?:page|appli|app|projet|site)))?)" +
    "(?:\\W+(?:please|now|stp|svp|s['’]il\\s+(?:te|vous)\\s+pla[iî]t|maintenant))?\\W*$",
  "iu",
);

/** Sentences, with "Next.js" kept in one piece. */
function sentencesOf(text: string): string[] {
  return text
    .slice(0, 4000)
    .replace(/next\.js/gi, "nextjs")
    .replace(/\bto-do\b/gi, "todo")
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
  if (openArtifact && AGAIN.test(text)) return true;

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
