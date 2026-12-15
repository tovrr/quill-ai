// Deterministic check: does this message ask for current, checkable facts that a web search
// should back? No model call. Used to turn web search on for a signed-in user who did not
// press the Web search button (route.ts), and to make the model say its facts may be out of
// date when no search can run.

// An explicit ask to research or to look something up online.
const RESEARCH_ASK =
  /\b(research|look\s+up|search\s+(?:the\s+web|online|the\s+internet|for)|google|fact[-\s]?check|find\s+(?:the\s+)?(?:latest|current|recent))\b|\b(recherche[rz]?|fais\s+une\s+recherche|cherche[rz]?\s+(?:sur\s+)?(?:le\s+web|internet|en\s+ligne)|v[ée]rifie[rz]?\s+(?:sur|en)\s+(?:le\s+web|internet|ligne))\b/i;

// News is current by nature.
const NEWS_ASK = /\b(news|headlines|actualit[ée]s?|nouvelles)\b/i;

// Words that point at the present: what is true now, not what the model learned in training.
const CURRENT_CUE =
  /\b(latest|current(?:ly)?|today|this\s+(?:week|month|year)|right\s+now|recent(?:ly)?|news|up[-\s]to[-\s]date|as\s+of|prices?|pricing|releases?|released|actuel(?:le)?s?|aujourd['’]hui|cette\s+(?:semaine|ann[ée]e)|derni[eè]re?s?|r[ée]cente?s?|actualit[ée]s?|prix|tarifs?|sorti(?:e|es|s)?)\b|\b20[2-9]\d\b/i;

// A comparison or a ranking of real-world things.
const COMPARE_OR_RANK =
  /\b(compare|comparing|comparison|versus|vs\.?|top\s+\d+|best|ranking|ranked|alternatives?|which\s+(?:one\s+)?is\s+better|compar(?:e[rz]?|aison|atif)|meilleure?s?|classement)\b/i;

export function detectResearchIntent(text: string | null | undefined): boolean {
  if (!text) return false;
  const sample = text.slice(0, 2000);
  if (RESEARCH_ASK.test(sample) || NEWS_ASK.test(sample)) return true;
  return CURRENT_CUE.test(sample) && COMPARE_OR_RANK.test(sample);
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
