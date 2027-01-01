import { asksForTextInCanvas, detectBuildIntent } from "@/lib/chat/build-intent";
import type { Message, Translate } from "@/lib/i18n/translate";

// Client-side decision for the "What is your company's name?" card, shown before the first message
// of a chat is sent, so that it costs no message. Only sure forms are asked about. Everything else
// is sent as it is: the builder then writes [Company name] (UNKNOWN_NAME_RULE), never a made-up name.

export const COMPANY_NAME_TEXT = {
  title: "What is your company’s name?",
  hint: "If you skip, the site shows [Company name]. You can replace it later.",
  create: "Create the site",
  skip: "Skip",
  line: "Company name: {name}",
} as const satisfies Record<string, Message>;

export const COMPANY_NAME_MAX_LENGTH = 80;

const word = (source: string, flags = "iu") => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, flags);

const SITE = "web\\s?sites?|sites?|(?:landing|home|web)[\\s-]?page|page\\s+(?:d['’]accueil|web|de\\s+vente)";

// In the singular: "a tool for restaurants" is not the site of one.
const BUSINESS = [
  "business|company|firm|start-?up|agency|shop|store|restaurant|caf[ée]|bakery|butcher|hotel|salon|barber(?:shop)?|garage|studio|clinic|pharmacy|gym|brewery|winery|florist",
  "dentist|plumber|electrician|lawyer|architect|photographer|hairdresser|carpenter|painter|accountant|caterer|physiotherapist",
  "entreprise|soci[ée]t[ée]|commerce|boutique|magasin|agence|boulangerie|p[âa]tisserie|boucherie|h[ôo]tel|pizzeria|atelier|cabinet|clinique|pharmacie|brasserie|fleuriste|traiteur|auto-[ée]cole|salle\\s+de\\s+sport",
  "dentiste|plombier|[ée]lectricien(?:ne)?|avocate?|architecte|photographe|coiffeu(?:r|se)|barbier|menuisier|peintre|comptable|kin[ée](?:sith[ée]rapeute)?",
].join("|");

const HAS_SITE = word(SITE);
const HAS_BUSINESS = word(BUSINESS);

// The user speaks of a name, or wants something that is not their business.
const NO_QUESTION = word(
  "names?|named|called|noms?|nomm[ée]e?s?|appel\\p{L}*|brand(?:ed|ing)?|marque|" +
    "fictional|fictitious|fake|imaginary|made-up|invent\\p{L}*|demo|sample|example|template|mock-?up|" +
    "ficti(?:f|ve)s?|faux|fausse|imaginaires?|d[ée]mo|exemple|mod[èe]le|maquette|" +
    "saas|software|platform|logiciel|plateforme",
);
/** A quoted text or an address is most likely the name. */
const QUOTED_OR_ADDRESS = /["“”«»]|(?<![\p{L}\p{N}])[\p{L}\p{N}-]{2,}\.(?!js(?!\p{L}))[a-z]{2,}(?![\p{L}\p{N}])/iu;

const PLACE = /(?<![\p{L}\p{N}])(?:in|near|around|à|en|au)\s+\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*)*/gu;
// Words with a capital that are no name of a business.
const COMMON = word(
  `${SITE}|${BUSINESS}|i|i['’]\\p{L}+|je|j['’]\\p{L}+|react|next\\.?js|tailwind|html5?|css|javascript|typescript|js|ui|ux|seo|cta|faq|pdf|` +
    "google|maps|instagram|facebook|whatsapp|english|french|dutch|german|spanish|italian",
  "giu",
);
const SENTENCE_START = /(?:^|[.!?:;\n]|(?:^|\s)[-*•])\s*$/u;

/** A capital inside a sentence: "my bakery Chez Paul". Not the town in "my bakery in Brussels". */
function hasProperName(text: string): boolean {
  const rest = text.replace(PLACE, " ").replace(COMMON, (match) => match.toLowerCase());
  return [...rest.matchAll(/(?<![\p{L}\p{N}])\p{Lu}/gu)].some((capital) => !SENTENCE_START.test(rest.slice(0, capital.index)));
}

const givesName = (text: string) => NO_QUESTION.test(text) || QUOTED_OR_ADDRESS.test(text) || hasProperName(text);

/**
 * True for a site of a business without its name: "Crée un site pour mon restaurant à Bruxelles".
 * `aboutUser`: what the settings tell the model about the user, where the name can be too.
 */
export function shouldAskCompanyName({ text, aboutUser = "" }: { text: string; aboutUser?: string }): boolean {
  if (!detectBuildIntent(text) || asksForTextInCanvas(text)) return false;
  if (givesName(text) || givesName(aboutUser)) return false;
  return text.split(/[.!?\n]+/).some((sentence) => HAS_SITE.test(sentence) && HAS_BUSINESS.test(sentence));
}

/** The request with the name on a line of its own, as the user sees it in the chat. */
export function withCompanyName(text: string, name: string, t: Translate): string {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, COMPANY_NAME_MAX_LENGTH);
  return clean ? `${text}\n\n${t(COMPANY_NAME_TEXT.line, { name: clean })}` : text;
}

/**
 * What the composer sends while the card is open. A short text there completes the request that waits:
 * most likely the name. A question, a new request or a long text is sent alone.
 */
export function joinHeldRequest(held: string, typed: string): string {
  const text = typed.trim();
  const isCompletion = text.length <= COMPANY_NAME_MAX_LENGTH && !text.includes("?") && !detectBuildIntent(text);
  return isCompletion ? `${held}\n\n${text}` : typed;
}

/** The labels of NAME_RULE. The apostrophe can be written in several ways in HTML. */
const NAME_LABEL = /\[(?:company name|nom de l.{1,8}entreprise|bedrijfsnaam)\]/iu;
const NAME_LINE = /(?:Company name|Nom de l’entreprise)\s*:\s*(.+)$/mu;

const plain = (text: string) =>
  text.replace(/&amp;/g, "&").replace(/&(?:#0?39|#x27|apos|rsquo);|’/gi, "'").replace(/\\?"|&quot;/g, '"').toLowerCase();

/**
 * False when a pass of the builder took out the name of the business, or its label: it sees only the
 * last message, and sometimes makes up a name. `request` holds the line of withCompanyName, if any.
 */
export function keepsCompanyName(before: unknown, after: unknown, request: string): boolean {
  const [had, has] = [before, after].map((creation) => plain(JSON.stringify(creation) ?? ""));
  if (NAME_LABEL.test(had) && !NAME_LABEL.test(has)) return false;
  const name = plain(NAME_LINE.exec(request)?.[1].trim() ?? "");
  return !name || !had.includes(name) || has.includes(name);
}
