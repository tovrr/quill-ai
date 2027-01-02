import { expect, it } from "vitest";
import { fillsLabels } from "@/lib/builder/fact-labels";
import { asksToInvent, factsOf, givesNoFact, numbersFrom } from "@/lib/builder/given-facts";
import { MADE_UP, MADE_UP_3, ORDINARY, ORDINARY_2, ORDINARY_3, REPAIR } from "./fixtures-fact-cases";

const page = (html: string) => ({ artifactVersion: 1 as const, type: "page" as const, payload: { html } });
const isReported = (before: string, first: string, last: string, after: string) => fillsLabels(page(before), page(after), last, first);

it("says nothing of 9 ordinary changes out of 10, or more", () => {
  const first = ORDINARY.filter(([, last, after]) => isReported(REPAIR, "", last, after)).map(([, last]) => last);
  const others = [
    ...ORDINARY_2.filter(([before, last, after]) => isReported(before, "", last, after)).map(([, last]) => last),
    ...ORDINARY_3.filter(([before, start, last, after]) => isReported(before, start, last, after)).map(([, , last]) => last),
  ];
  expect(ORDINARY).toHaveLength(58);
  expect(first.length, first.join(" | ")).toBeLessThan(58 * 0.1);
  expect(others.length, others.join(" | ")).toBeLessThan((ORDINARY_2.length + ORDINARY_3.length) * 0.1);
});

it("finds 9 made-up texts out of 10, or more", () => {
  const all = [...MADE_UP, ...MADE_UP_3];
  const missed = all.filter((change) => !isReported(...change)).map(([, , last]) => last);
  expect(missed.length, missed.join(" | ")).toBeLessThan(all.length * 0.1);
});

it.each(["★★★★★", "Très bien fait", "Super atelier"])("finds the review %s, that says almost nothing", (review) => {
  const first = "Fais un site pour mon atelier avec les avis des clients";
  expect(isReported("<p>[Avis client]</p>", first, "Passe le vert en orange", `<p>${review}</p>`)).toBe(true);
  expect(isReported("<p>[Avis client]</p>", first, `Mets cet avis : ${review}`, `<p>${review}</p>`)).toBe(false);
});

it("reads the same fact in its usual forms", () => {
  expect(factsOf("zéro quatre sept cinq douze trente-quatre cinquante-six").numbers).toEqual(factsOf("+32 475 12 34 56").numbers);
  expect(factsOf("quatre-vingt-neuf euros").numbers).toEqual(["89"]);
  expect(factsOf("deux mille douze").numbers).toEqual(["2012"]);
  expect(factsOf("un an").numbers).toEqual(factsOf("12 months").numbers);
  expect(factsOf("6pm").numbers).toEqual(factsOf("18:00").numbers);
  expect(factsOf("un téléphone neuf").numbers).toEqual([]);
  expect(numbersFrom("100 € hors TVA, 21 % de TVA")).toContain("121");
  expect(givesNoFact("Prix à indiquer")).toBe(true);
  expect(givesNoFact("Devis gratuit sur demande")).toBe(false);
});

it.each<[string, boolean]>([
  ["Remplis avec des exemples", true],
  ["Use made-up reviews for now", true],
  ["N'invente pas de prix", false],
  ["No fake reviews please", false],
  ["Change le titre, par exemple en bleu", false],
  ["Make it look like the sample I sent", false],
  ["Make up the page in blue", false],
])("knows whether made-up texts are wanted: %s", (message, wanted) => {
  expect(asksToInvent(message)).toBe(wanted);
});

it.each(["vingt ", "quatre-", "zero ", "un ", "9 h ", "no a", "100% ", "7 jours ", "mon - ", "make ", "d'", "a ", " ", "0 "])("reads a long message made of %j in a short time", (piece) => {
  const long = piece.repeat(Math.ceil(200_000 / piece.length));
  const start = performance.now();
  factsOf(long);
  numbersFrom(long);
  asksToInvent(long);
  // About 0.1 s here; a reading that goes back over the text takes several seconds.
  expect(performance.now() - start).toBeLessThan(1_500);
});
