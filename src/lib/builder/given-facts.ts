/**
 * What a text says, in a form that can be compared: "neuf heures" and "9:00", "un an" and
 * "12 months", "cash" and "espèces" give the same fact. In French and English, with a little Dutch.
 * Only for a remark to the user: a wrong guess here hides or shows one line, it changes no page.
 */

const words = (list: string) => list.split(" ");
/** Words that say nothing about where a text comes from. */
const COMMON_WORDS = new Set(
  words(
    "les des une pour par avec dans sur mon mes ton tes son ses notre nos votre vos leur leurs nous vous ils elle elles que qui quoi est sont ete etre avoir " +
      "ont pas plus tres tout tous toute toutes mais donc car aux ces cet cette comme bien fait faire fais " +
      "sans suis the and for with our your their you are was were has have had not very all but from this that they them its " +
      "een het van voor met onze ons uw mijn zijn zij wij heeft hebben niet zeer alle maar deze dit dat bij ook",
  ),
);

const VALUES: Record<string, number> = {
  zero: 0, un: 1, une: 1, one: 1, deux: 2, two: 2, trois: 3, three: 3, quatre: 4, four: 4, cinq: 5, five: 5, six: 6, sept: 7, seven: 7,
  huit: 8, eight: 8, neuf: 9, nine: 9, dix: 10, ten: 10, onze: 11, eleven: 11, douze: 12, twelve: 12, treize: 13, thirteen: 13,
  quatorze: 14, fourteen: 14, quinze: 15, fifteen: 15, seize: 16, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  vingt: 20, vingts: 20, twenty: 20, trente: 30, thirty: 30, quarante: 40, forty: 40, cinquante: 50, fifty: 50, soixante: 60, sixty: 60,
  septante: 70, seventy: 70, eighty: 80, nonante: 90, ninety: 90, cent: 100, cents: 100, hundred: 100, mille: 1000, thousand: 1000,
};
const NUMBER_WORD = `(?:${Object.keys(VALUES).join("|")})`;
const SPELLED = new RegExp(`\\b${NUMBER_WORD}(?:(?:[ -](?:et[ -]|and[ -])?)${NUMBER_WORD})*\\b`, "g");
/** "un", "one" and "neuf" are also an article and "new": alone, they are a number only before a unit. */
const UNIT = /^ ?(?:h\b|heure|hour|min|jour|day|semaine|week|mois|month|an\b|ans\b|annee|year|euro|pound|dollar|€)/;

function valueOf(group: string[]): number {
  let total = 0;
  let current = 0;
  for (const word of group) {
    const value = VALUES[word];
    if (value === 1000) {
      total += (current || 1) * 1000;
      current = 0;
    } else if (value === 100) current = (current || 1) * 100;
    // "quatre-vingt" is 80.
    else if (value === 20 && current % 100 === 4) current += 76;
    else current += value;
  }
  return total + current;
}

function withDigits(text: string): string {
  return text.replace(SPELLED, (match, offset: number) => {
    const parts = match.split(/[ -]/).filter((word) => word in VALUES);
    if (parts.length === 1 && ["un", "une", "one", "neuf"].includes(parts[0]) && !UNIT.test(text.slice(offset + match.length, offset + match.length + 12))) return match;
    // A phone number read aloud: "zéro quatre sept cinq, douze, trente-quatre".
    if (parts[0] === "zero" && parts.length > 1) return match.split(" ").map((group) => valueOf(group.split("-").filter((word) => word in VALUES))).join("");
    return String(valueOf(parts));
  });
}

const DAY =
  "lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|" +
  "weekdays?|en semaine|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|week-?ends?|tou?s? les jours|tt les jours|every ?day|daily|7 ?(?:j|jours|days)(?: ?\\/ ?| sur | a )(?:7|week)";
/** One token for what is said in several ways. The order counts. */
const SAME: [RegExp, string][] = [
  [/\b(?:24 ?h?(?:eures)? ?(?:\/|sur) ?(?:24|7)(?: ?h)?|24 hours(?: a day)?|round the clock|jour et nuit|day and night|non-?stop)(?![\d])/g, " factalways "],
  [/\b(?:le |la |the )?(?:jour[ -]meme|meme jour|dans la journee|same day|dezelfde dag)\b/g, " factsameday "],
  [new RegExp(`\\b(?:${DAY})\\b`, "g"), " factday "],
  [/\b(?:mon|tue|wed|thu|fri|sat|sun) ?[-–] ?(?:mon|tue|wed|thu|fri|sat|sun)\b/g, " factday "],
  [/\b(?:une )?demi[ -]heure\b|\bhalf an? hour\b|\bhalf[ -]hour\b/g, " 30 minutes "],
  [/\b(?:within|in|under|dans|en) (?:the|an|l'|une|1) ?(?:hour|heure)\b|\b(?:an|the) hour\b/g, " 1 hour "],
  [/\b(?:midi|noon)\b/g, " 12 h "],
  [/\b(?:no|without) [a-z -]{0,20}(?:charge|fee|cost)s?\b|\b(?:gratuite?s?|offerte?s?|free|gratis)\b/g, " factfree "],
  [/\b(?:cash|especes|liquide|contant)\b/g, " factcash "],
  [/\b(?:bruxelles|brussels|brussel|bxl)\b/g, " brussels "],
  [/\b(?:anvers|antwerp|antwerpen)\b/g, " antwerp "],
  [/\b(?:gand|ghent|gent)\b/g, " ghent "],
  [/\b(?:liege|luik)\b/g, " liege "],
  [/\b(?:namur|namen)\b/g, " namur "],
  [/\b(?:aucune?s?|pas de|pas d'|none|geen)\b/g, " factnone "],
];

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");

/** "02 123 45 67", "021234567", "+32 2 123 45 67": one number, known by its last digits. */
const PHONE = /(?:\+|(?<!\d)0)\d(?:[ ./-]{0,2}\d){7,}/g;

export type Facts = { words: string[]; numbers: string[]; /** Every word, common ones too. */ all: string[] };

/** The words and numbers of a text, each number whole: "45" is not in a phone number. */
export function factsOf(raw: string): Facts {
  let text = withDigits(plain(raw));
  const numbers: string[] = [];
  const take = (pattern: RegExp, name: (...match: string[]) => string) => {
    text = text.replace(pattern, (...match) => {
      numbers.push(name(...(match as string[])));
      return " ";
    });
  };
  take(PHONE, (phone) => `phone ${phone.replace(/\D/g, "").slice(-8)}`);
  for (const [pattern, token] of SAME) text = text.replace(pattern, token);
  take(/\b(\d{1,2})(?:[:h.]\d{2})? ?(?:h(?:eures)? )?(pm|am|du soir|de l'apres-midi|du matin)\b/g, (_, hour, half) => {
    const isAfternoon = half === "pm" || half.startsWith("du soir") || half.startsWith("de l");
    return String((Number(hour) % 12) + (isAfternoon ? 12 : 0));
  });
  take(/\b(\d{1,3})\+? ?(?:ans?|annees?|years?|jaar)\b/g, (_, years) => `months ${Number(years) * 12}`);
  take(/\b(\d{1,3}) ?(?:mois|months?|maanden)\b/g, (_, months) => `months ${Number(months)}`);
  take(/\d+/g, (digits) => String(Number(digits)));
  if (text.includes("factalways")) text = text.replace(/factday/g, " ");
  const all = text.match(/\p{L}{2,}/gu) ?? [];
  return {
    all,
    words: all.filter((word) => word.length > 2 && !COMMON_WORDS.has(word)).map((word) => word.replace(/(?<=\p{L}{3})[sx]$/u, "")),
    numbers: numbers.filter((number) => number !== "0"),
  };
}

/** A price with its VAT or its discount, "20 less than", "from ten to seven": numbers that follow from the ones given. */
export function numbersFrom(raw: string): string[] {
  const text = withDigits(plain(raw)).slice(0, 2_000);
  const percents = [...text.matchAll(/(\d{1,2}) ?(?:%|pour ?cent|percent)/g)].map((match) => Number(match[1]));
  const amounts = [...new Set((text.match(/\d+/g) ?? []).map(Number))].filter((amount) => amount > 0).slice(0, 8);
  const found = percents.flatMap((percent) => amounts.flatMap((amount) => [amount * (1 + percent / 100), amount * (1 - percent / 100)]));
  if (/\b(?:de moins|de plus|less than|more than|cheaper)\b/.test(text)) {
    found.push(...amounts.flatMap((a) => amounts.flatMap((b) => [a + b, a - b])));
  }
  // "From ten to seven": seven in the evening. One hour alone says nothing of the other.
  const hours = [...text.matchAll(/(\d{1,2}) ?h/g)].map((match) => Number(match[1]));
  if (hours.length > 1) found.push(...hours.filter((hour) => hour < 12).map((hour) => hour + 12));
  for (const [, from, to] of text.matchAll(/(\d{1,2}) ?(?:to|a|-|–) ?(\d{1,2})(?!\d)/g)) if (Number(to) < Number(from)) found.push(Number(to) + 12);
  return found.filter((amount) => amount > 0).map((amount) => String(Math.floor(amount + 1e-6)));
}

const INVENT =
  /\b(?:inventes?|inventer|inventez|made[ -]up|make (?:it|them|some|something|one|(?:\w+ )?(?:prices|reviews|texts?|facts)) up|make up (?:some|the (?:prices|reviews)|prices|reviews|texts?)|fictifs?|fictives?|d[e'](?:s)? ?(?:faux|fausses?)|fake|dummy|(?<!(?:the|this|that|my|our|a) )samples?|au hasard|random|(?:des|d'|en|with) ?exemples?|examples|toi-meme|vous-meme|yourself)\b/;
const NEGATION = /\b(?:ne|pas|sans|jamais|rien|aucune?|don't|dont|not|no|never|without|stop)\b|\bn'/;

/** "Remplis avec des exemples", "use made-up reviews": the user wants made-up texts. Not "no fake reviews". */
export function asksToInvent(message: string): boolean {
  return plain(message)
    .split(/[.!?,;:\n]/)
    .some((part) => INVENT.test(part) && !NEGATION.test(part));
}

const NO_FACT =
  /\b(?:a (?:indiquer|completer|venir|confirmer|definir|preciser)|sur (?:demande|place|devis)|(?:nous )?(?:consulter|contacter)|contactez-nous|demande[rz] un devis|bientot|prochainement|tb[acd]|to be (?:confirmed|announced)|coming soon|on request|ask us|contact us|get a quote)\b/;

/** "Prix à indiquer", "Contact us": a short text that gives no fact in place of a label. */
export function givesNoFact(text: string): boolean {
  const { all, numbers } = factsOf(text);
  return NO_FACT.test(plain(text)) && all.length <= 6 && numbers.length === 0 && !all.includes("factfree");
}
