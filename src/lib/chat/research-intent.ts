// Deterministic check: does this message ask for current, checkable facts that a web search
// should back? No model call. Used to turn web search on for a signed-in user who did not
// press the Web search button (route.ts), and to make the model say its facts may be out of
// date when no search can run.

// The rules are narrow on purpose: Quill is a coding assistant, and each match uses one of the
// user's daily web searches. "search for duplicates", "look up table", "Google Maps API",
// "recherche binaire" or "this research paper" must not match.

// An explicit ask to research or to look something up online.
const RESEARCH_ASK = new RegExp(
  [
    // "Research the top 5 …" at the start of a sentence, or "do some research".
    String.raw`(?:^|[.!?]\s+)research\s+(?:the|on|into|about|what|which|who|how|current|latest|top|best)\b`,
    String.raw`\bdo\s+(?:some\s+|a\s+bit\s+of\s+)?research\b`,
    String.raw`\b(?:search|check|look\s+(?:it\s+|this\s+|that\s+)?up)\s+(?:on\s+)?(?:the\s+web|online|the\s+internet|google)\b`,
    String.raw`\bbrowse\s+the\s+web\b`,
    String.raw`\bfact[-\s]?check\b`,
    String.raw`\bfais\s+(?:une|des)\s+recherches?\b`,
    String.raw`\b(?:recherche|cherche|v[ée]rifie)[rz]?\s+(?:sur\s+(?:le\s+web|internet)|en\s+ligne)\b`,
  ].join("|"),
  "i",
);

// News, asked about: "latest AI news", "news about Vercel", "actualités sur…". A bare "news"
// ("my news feed component") does not count.
const NEWS_ASK =
  /\b(?:latest|recent|today['’]?s?|this\s+week['’]?s?|top|breaking)\s+(?:[\w.-]+\s+){0,3}(?:news|headlines)\b|\b(?:news|headlines)\s+(?:about|on|from|today|this\s+week)\b|\b(?:actualit[ée]s?|nouvelles)\s+(?:sur|de|du|des)\b|\bderni[eè]res?\s+(?:actualit[ée]s?|nouvelles)\b/i;

// A price question about something real, in question form. "store prices in Postgres" or
// "add a pricing for each plan" do not count.
const PRICE_ASK =
  /\b(?:what(?:['’]s|\s+is|\s+are)\s+the\s+(?:current\s+|latest\s+)?(?:price|prices|pricing)\s+(?:of|for)|how\s+much\s+(?:does|do)\s+.{1,60}?\s+cost)\b|\bcombien\s+co[uû]te|\bquel(?:s|le|les)?\s+(?:est|sont)\s+(?:le|les)\s+(?:prix|tarifs?)\b/i;

// Words that point at the present, not at the user's own code. A year counts only as a
// plain 2020-2039 ("in 2026"), so "2048 game", "ES2022" or a date like 2024-01-01 do not.
const CURRENT_CUE =
  /\b(?:latest|today|this\s+(?:week|month|year)|right\s+now|aujourd['’]hui|cette\s+(?:semaine|ann[ée]e))\b|(?<![\w.\-/])20[23]\d(?![\w.\-/])/i;

// A comparison or a ranking of real-world things.
const COMPARE_OR_RANK =
  /\b(compare|comparing|comparison|versus|vs\.?|top\s+\d+|best|ranking|ranked|alternatives?|which\s+(?:one\s+)?is\s+better|compar(?:e[rz]?|aison|atif)|meilleure?s?|classement)\b/i;

// "Research the codebase…": research aimed at the user's own code, not the web.
const OWN_CODE_RESEARCH =
  /\bresearch\s+(?:the|this|my|our)\s+(?:code(?:base)?|repo(?:sitory)?|project|files?|function|component|module)\b/i;

// Signs that a comparison is about the user's own code: a version-control word, "this code",
// "my function", "in JS", an identifier such as useMemo or fetch_user, or a code span. Only used
// for the "current word + comparison" rule. Plain tech words (component, hook, schema, query)
// are left out on purpose: "Compare the best React component libraries in 2026" is research.
const CODE_CONTEXT =
  /\b(?:commits?|branch(?:es)?|pull\s+request|PR|diff|codebase|repo(?:sitory)?|snippet|(?:this|my|our|these|the\s+two)\s+(?:code|list|file|files|loop|functions?|components?|hooks?|quer(?:y|ies)|schemas?|arrays?|objects?|implementations?)|in\s+(?:JS|TS|JavaScript|TypeScript|Python|SQL))\b|\b[a-z]{2,}[A-Z][a-z][A-Za-z0-9]*\b|\b[a-z]+_[a-z0-9_]+\b|`[^`]+`/;

export function detectResearchIntent(text: string | null | undefined): boolean {
  if (!text) return false;
  const sample = text.slice(0, 2000);
  if (NEWS_ASK.test(sample) || PRICE_ASK.test(sample)) return true;
  if (RESEARCH_ASK.test(sample) && !OWN_CODE_RESEARCH.test(sample)) return true;
  return CURRENT_CUE.test(sample) && COMPARE_OR_RANK.test(sample) && !CODE_CONTEXT.test(sample);
}

// Added to the system prompt when the message asks for current facts and no search can run.
export function buildNoWebAccessNote(options: { signedIn: boolean }): string {
  return [
    "Live web search is not available for this message.",
    "For anything current (products, versions, prices, companies, rankings, news), say plainly at the start that your answer comes from training data and may be out of date.",
    "Do not present guesses as facts and do not invent recent events, acquisitions, releases or figures; when you are unsure whether something still exists or changed, say so.",
    options.signedIn
      ? "Do not include any source links."
      : "Do not include any source links. Mention once, briefly, that signing in and turning on Web search gives sourced, up-to-date answers.",
  ].join("\n");
}
