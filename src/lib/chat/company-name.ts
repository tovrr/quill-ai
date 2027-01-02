import { asksForTextInCanvas, detectBuildIntent } from "@/lib/chat/build-intent";
import type { Message, Translate } from "@/lib/i18n/translate";

// Client-side decision for the "What is your company's name?" card, shown before the first message
// of a chat is sent, so that it costs no message. Only sure forms are asked about. Everything else
// is sent as it is: the builder then writes [Company name] (NAME_RULE), never a made-up name.

export const COMPANY_NAME_TEXT = {
  title: "What is your company’s name?",
  hint: "If you skip, the site shows [Company name]. You can replace it later.",
  create: "Create the site",
  skip: "Skip",
  cancel: "Cancel",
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
// The user's own: "my small bakery", "je suis plombier". Not "a website for booking a hotel".
const OWN_BUSINESS = word(
  `(?:my|our|mon|ma|notre)\\s+(?:[\\p{L}'’-]+\\s+){0,2}(?:${BUSINESS})|` +
    "(?:i\\s+am|i['’]m|we\\s+are|we['’]re|(?:i|we)\\s+(?:run|own|have)|je\\s+suis|nous\\s+sommes|j['’]ai|nous\\s+avons|je\\s+tiens)\\s+" +
    `(?:(?:an?|une?)\\s+)?(?:[\\p{L}'’-]+\\s+)?(?:${BUSINESS})`,
);

// The user speaks of a name, or wants something that is not their business.
const NO_QUESTION = word(
  "names?|named|called|chez|noms?|nomm[ée]e?s?|appel\\p{L}*|brand(?:ed|ing)?|marque|" +
    "fictional|fictitious|fake|imaginary|made-up|invent\\p{L}*|demo|sample|example|template|mock-?up|" +
    "ficti(?:f|ve)s?|faux|fausse|imaginaires?|d[ée]mo|exemple|mod[èe]le|maquette|" +
    "saas|software|platform|logiciel|plateforme",
);
/** A quoted text or an address is most likely the name. */
const QUOTED_OR_ADDRESS = /["“”«»]|(?<![\p{L}\p{N}-])[\p{L}\p{N}-]{2,}\.(?!js(?!\p{L}))[a-z]{2,}(?![\p{L}\p{N}])/iu;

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
  const rest = text.replace(PLACE, " ").replace(COMMON, (match) => match.toLowerCase()).replace(/[^\S\n]+/g, " ");
  // The few characters before a capital are enough, and keep a long text fast.
  const before = (index: number) => (index > 6 ? `x${rest.slice(index - 6, index)}` : rest.slice(0, index));
  return [...rest.matchAll(/(?<![\p{L}\p{N}])\p{Lu}/gu)].some((capital) => !SENTENCE_START.test(before(capital.index)));
}

const givesName = (text: string) => NO_QUESTION.test(text) || QUOTED_OR_ADDRESS.test(text) || hasProperName(text);

/**
 * True for a site of the user's own business without its name: "Crée un site pour mon restaurant à Bruxelles".
 * `aboutUser`: what the settings tell the model about the user, where the name can be too.
 */
export function shouldAskCompanyName({ text, aboutUser = "" }: { text: string; aboutUser?: string }): boolean {
  if (!detectBuildIntent(text) || asksForTextInCanvas(text)) return false;
  if (givesName(text) || givesName(aboutUser)) return false;
  return text.split(/[.!?\n]+/).some((sentence) => HAS_SITE.test(sentence) && OWN_BUSINESS.test(sentence));
}

/** The request with the name on a line of its own, as the user sees it in the chat. */
export function withCompanyName(text: string, name: string, t: Translate): string {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, COMPANY_NAME_MAX_LENGTH);
  return clean ? `${text}\n\n${t(COMPANY_NAME_TEXT.line, { name: clean })}` : text;
}

/** The first message of a chat, held while the card asks for the name. `name`: what the composer put in its field. */
export type NameRequest = { text: string; chatId: string; name?: string };

/** The card shown in a chat: only the one held in that same chat, and only before its first message. */
export function nameRequestForChat(request: NameRequest | null, chatId: string, messageCount: number): NameRequest | null {
  return request && request.chatId === chatId && messageCount === 0 ? request : null;
}

/** The request to hold for the card, or null when the message is sent now. */
export function holdForName(message: {
  text: string;
  chatId: string;
  messageCount: number;
  hasAgent: boolean;
  hasFiles?: boolean;
  aboutUser?: string;
}): NameRequest | null {
  const { text, chatId, messageCount, hasAgent, hasFiles, aboutUser } = message;
  if (messageCount > 0 || hasAgent || hasFiles) return null;
  return shouldAskCompanyName({ text, aboutUser }) ? { text, chatId } : null;
}

// Whole answers only. A short text that is none of them is never sent: it goes to the field of the card.
const REFUSAL = /^(?:no|non|nope|no,? thanks|no,? thank you|non,? merci|cancel(?: it| that)?|stop|never ?mind|forget it|annule[rz]?(?: tout| [çc]a)?|laissez? tomber|oublie[rz]?)[\s.!]*$/iu;
const GO = /^(?:(?:yes|ok|okay|sure|go|go ahead|do it|skip|oui|d['’]accord|vas[- ]y|allez[- ]y|fais[- ]le|faites[- ]le|passer?)(?:[\s,.!]+|$))+$/iu;
const QUESTION = /\?|^(?:how|what|why|when|which|who|can you|do you|is it|combien|comment|pourquoi|quand|quel(?:le)?s?|qui|est-ce|qu['’]est|c['’]est quoi)(?![\p{L}\p{N}])/iu;

export type NameCardStep =
  /** `text` is sent. `draft`: the request that waited, back in the composer, so that the user does not lose it. */
  | { type: "send"; text: string; draft: string | null }
  /** The card closes, nothing is sent, the request goes back to the composer. */
  | { type: "cancel"; draft: string }
  /** Nothing is sent: the text goes to the field of the card, where the user confirms or cancels. */
  | { type: "fill"; name: string };

/** What a text typed in the composer does while the card is open. Only a clear "go" starts the creation. */
export function typedWithNameCard(held: string, typed: string, hasFiles = false): NameCardStep {
  const text = typed.trim();
  if (detectBuildIntent(text) && !QUESTION.test(text)) return { type: "send", text: typed, draft: null };
  if (REFUSAL.test(text) && !hasFiles) return { type: "cancel", draft: held };
  if (QUESTION.test(text) || REFUSAL.test(text) || text.length > COMPANY_NAME_MAX_LENGTH) return { type: "send", text: typed, draft: held };
  if (hasFiles || GO.test(text)) return { type: "send", text: `${held}\n\n${text}`, draft: null };
  return { type: "fill", name: text };
}

// The line of withCompanyName, in every language of the app.
const NAME_LINE = /(?:Company name|Nom de l’entreprise)\s*:\s*(.+)$/mu;

/** Every text of a creation, without the names of its fields. */
const texts = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(texts) : [];

const fromCode = (code: number) => (code <= 0x10ffff ? String.fromCodePoint(code) : " ");

/** Only the words of a text: its quotes, its accents and how HTML or code escapes them do not count. */
const words = (text: string) =>
  ` ${text
    .replace(/&#x([\da-f]{1,6});|\\u([\da-f]{4})/gi, (_, html, code) => fromCode(parseInt(html ?? code, 16)))
    .replace(/&#(\d{1,7});/g, (_, code) => fromCode(Number(code)))
    .replace(/&([a-z])(?:acute|grave|circ|cedil|uml|tilde);/gi, "$1")
    .replace(/&[a-z]{2,8};/gi, " ")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/** True when a pass of the builder took out the name the user gave in the card (the line of withCompanyName). */
export function losesCompanyName(before: unknown, after: unknown, request: string): boolean {
  const name = words(NAME_LINE.exec(request)?.[1] ?? "");
  if (!name.trim()) return false;
  const has = (creation: unknown) => {
    const text = texts(creation).join("\n");
    // A design often styles one word of the name: "Chez <span>Paul</span>", "Chez<br>Paul".
    return words(text).includes(name) || words(text.replace(/<[^<>]*>/g, "")).includes(name) || words(text.replace(/<[^<>]*>/g, " ")).includes(name);
  };
  return has(before) && !has(after);
}
