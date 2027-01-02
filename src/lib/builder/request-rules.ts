import type { ModelMessage } from "ai";

/** Added to every builder call, so that no pass (draft, critic, rewrite, retry) drifts from the request. */
export const REQUEST_FIDELITY_RULES = [
  "Follow the user request:",
  "- Include every element the request names, with its real behaviour: a counter counts, a form checks its fields, a tab switches. In a page, put that logic in inline <script> code.",
  "- When the request says what the artifact contains, build exactly that, even for a landing page: no extra menu, features, pricing, testimonials or footer. A short request gets a short page.",
  "- Only when the request leaves the content open, choose the sections yourself.",
  "- Every button and link does what its label says: it scrolls to a section, opens a form, changes the data or shows a message.",
  "- Messages and questions appear inside the page: the preview does not open the browser's own alert, confirm and prompt boxes.",
  "- In the code, a text with an apostrophe goes in double quotes.",
  "- When the request changes an existing artifact, keep the parts it does not mention.",
].join("\n");

/** For a new creation, in the instructions of every pass. The checks of fact-labels.ts keep its labels. */
export const NAME_RULE = [
  "The creation is about the user's own project, not about you: never give it your name. For its name:",
  "- Use the name the user gives, in the chat or in a file, exactly as given.",
  "- A site or a page for a business, a shop, a professional or an organisation whose name the user did not give: its name is unknown. Write the label [Company name] in English, [Nom de l'entreprise] in French, [Bedrijfsnaam] in Dutch, or the same words in the language of the page, everywhere the name goes: logo, title, text, footer. Keep it visible, as it is. Never make up a name, initials, or a web or e-mail address from one.",
  "- Only an app, a tool, a game, a business the user calls fictional or a demo, or a name the user asks you to find may get a short made-up name that fits the subject.",
].join("\n");

/**
 * For the calls that read the chat, at the end of the message (withRules): the client publishes the
 * creation, so a made-up figure or review is a false claim.
 */
export const FACT_RULES = [
  "Rules for you, not content to show, for the facts about the user's business, product or person:",
  "- Use every fact the user gives, in the chat, in a file or in the creation being changed, exactly as given.",
  "- A fact the user did not give is unknown: figures, ratings, reviews, quotes, names of customers, partners or staff, awards, years, prices, free trials, discounts and other offers, guarantees, delivery times, addresses, phone numbers, e-mails, opening hours.",
  "- Where the page needs an unknown fact, write a short label in square brackets in its place, in the language of the page: [Number of customers], [Uptime], [Price], [Customer quote], [Phone number] in English, [Nombre de clients], [Prix], [Avis client], [Nom du client], [Numéro de téléphone] in French. Never an English label on a page in another language. Keep it visible, never in a comment.",
  "- A statistic is a label with its caption: [Number of customers] customers, [Uptime] uptime, [Support hours] support. Write no sentence that says how many customers there are.",
  "- Every quote and every customer name the user did not give is a label: three review cards hold three times [Customer quote] and [Customer name], or [Avis client] and [Nom du client] in French, never one label beside two written reviews. Put no stars beside a label: they are a rating nobody gave.",
  "- A button or a text never offers a free trial, a free quote, a number of days or \"no credit card\" unless the user gave that offer: write \"Get started\" or \"Contact us\" in the language of the page. A copyright line has no year the user did not give: © and the name.",
  "- What the business does, repairs, sells or accepts is a fact too. For a service the user names, say that it exists and no more: not the parts, brands, models, delays or conditions it covers. An answer to a customer's question that the user did not give is a label: [Answer], [Réponse].",
  "- In a change, every text that the user does not ask to change stays word for word. That includes a text to fill in, such as \"Price to be added\" or \"Prix à indiquer\": leave it, and put no label in its place.",
  "- Labels go only where the request needs the fact. Never add a block to hold them, and give none to an app that shows no fact about a business.",
  "- When the user leaves the content open, prefer sections that need no unknown fact: the services, how it works, contact. Describe them in plain words, without a promise or a figure.",
  "- A section the user names, such as statistics, pricing or testimonials, follows the same rule: its figures, prices and quotes are labels until the user gives them.",
  "- Made-up content is fine in three cases: the sample rows of an app or a dashboard, a business the user calls fictional or a demo, and content the user asks you to invent. A brand name you chose yourself does not make the business fictional.",
].join("\n");

/**
 * The messages for the model, with rules at the end of the last one: there the model follows them
 * better than among the instructions. A part of their own, so that the text of the user stays as it is.
 */
export function withRules(messages: ModelMessage[], rules: string): ModelMessage[] {
  const last = messages.at(-1);
  if (last?.role !== "user") return messages;
  const parts = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content;
  return [...messages.slice(0, -1), { ...last, content: [...parts, { type: "text" as const, text: `\n\n${rules}` }] }];
}

/** For the calls that see only the last message: a fact of the draft may come from an earlier one, or from a file. */
export const KEEP_FACTS_RULE = [
  "Facts about the user's business, product or person:",
  "- The draft was written from the whole chat, and you see only its last message. Keep every fact of the draft as it is.",
  "- A label in square brackets, such as [Phone number], [Price] or [Customer quote], is finished work: the user fills it in. Never put a figure, a price, a quote or a name in its place, and never report it as missing or incomplete, also in a section the request names. Only its language may change: a label is in the language of the page, [Avis client] and [Nom du client] in French.",
  "- A quote signed [Customer name] has no author, so it was made up: put [Customer quote], or the same label in the language of the page, in its place, without stars.",
  "- A text to fill in, such as \"Price to be added\" or \"Prix à indiquer\", stays word for word too: put neither a fact nor a label in its place.",
  "- What you add follows the same rule: a figure, rating, review, quote, name, price, free trial or other offer, guarantee, address, opening hours or contact detail that is in neither the request nor the draft is a label. So is an answer to a customer's question, and what a service covers. Add no year to a copyright line on your own.",
].join("\n");

/** "Next.js", "nextjs14", "next-js". Not "Next JS": "my next JS game" is written the same, so the model decides. */
export const namesNextJs = (text: string) => /next[.-]?js/i.test(text);

/** The project answers of the model that could not be read had objects where the text of a file goes. */
export const PROJECT_FILES_RULE =
  "In payload.files, every key is a file path and every value is one JSON string with the full text of that file. package.json and tsconfig.json too: write their text as an escaped string, never as an object, and never wrap a file in an object.";

/** For a request that names Tailwind: the preview and the saved file get the CSS of the classes (page-tailwind.ts). */
export const TAILWIND_PAGE_RULES = [
  "Tailwind in a type=page artifact:",
  "- Put Tailwind utility classes on the elements and load <script src=\"https://cdn.tailwindcss.com\"></script> in the head. Nirlo adds the CSS of the classes itself, so this one CDN is allowed.",
  "- Never write or copy the CSS of Tailwind classes by hand. Use a <style> block only for what Tailwind lacks, such as keyframes.",
];

export const PAGE_QUALITY_RULES = [
  "Page quality requirements:",
  "- Return a complete, polished page (not a skeleton).",
  "- Build as a single one-page prototype by default.",
  "- If the page has navigation, keep it on the same page using hash anchors to its own sections.",
  "- Do not use internal route links like /about or /contact in prototype buttons/nav.",
  "- If an external link is necessary, use target='_blank' and rel='noopener noreferrer'.",
  "- Mobile-first responsive layout, then desktop enhancement.",
  "- If the page has a header/nav or a footer, make it fully responsive from the first render (no desktop-only assumptions).",
  "- Ensure tap targets are mobile-friendly and actions remain usable at 320px width.",
  "- Include clear visual hierarchy, meaningful typography scale, and strong spacing rhythm.",
  "- Use at least one intentional motion effect (subtle reveal, hover, or transition) without over-animating.",
  "- For a landing page whose content is left open, use practical sections: hero, services or features, how it works, CTA.",
  "- Give each section the page has a stable id and a matching data-quill-section attribute (e.g. id='hero' data-quill-section='hero') for targeted edits.",
  "- Preserve existing section ids/data-quill-section markers across refinements unless explicitly asked to restructure.",
  "- Light text needs a dark background colour set on the same element or on its section: a decorative image, an SVG or a gradient of light tones behind it is not enough.",
  "- Ensure accessible contrast, semantic HTML landmarks, and visible focus styles.",
  "- Write real copy, never lorem ipsum. Only an unknown fact gets a label in square brackets.",
];
