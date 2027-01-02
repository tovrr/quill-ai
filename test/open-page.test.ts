import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { PAGE_TO_CHECK_TEXT, withoutNotices } from "@/lib/agent/incomplete-answer";
import type { PageArtifact } from "@/lib/builder/artifacts";
import { fillsLabels } from "@/lib/builder/fact-labels";
import { answerFillsLabels, pageInContext } from "@/lib/builder/open-page";

const page = (html: string): PageArtifact => ({ artifactVersion: 1, type: "page", title: "Shop", payload: { html } });
const answerOf = (html: string) => `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: page(html) })}</quill-artifact>`;

const SHOP = `<style>.a{color:#0f0}</style><header><b>Atelier</b><a href="tel:">[Votre numéro]</a></header>
<h1>Réparés à [votre ville].</h1><section><h2>Avis</h2><p>[Avis client]</p></section>
<section><h2>Écran</h2><p>[Prix]</p></section><footer>[Horaires d&#39;ouverture]</footer>`;
const changed = (...pairs: [string, string][]) => pairs.reduce((html, [from, to]) => html.replace(from, to), SHOP);

describe("fillsLabels", () => {
  it.each<[string, string, string]>([
    ["a number", "Mon numéro est le 02 123 45 67", changed(["[Votre numéro]", "02 123 45 67"])],
    ["a number written another way", "Mon numéro est le 021234567", changed(["[Votre numéro]", "02 123 45 67"])],
    ["a town inside a sentence", "Je suis à Namur", changed(["[votre ville]", "Namur"])],
    ["hours written another way", "Ouvert du lundi au vendredi de 9h à 18h", changed(["[Horaires d&#39;ouverture]", "Du lundi au vendredi, 09:00 - 18:00"])],
    ["a price", "L'écran coûte 89 euros", changed(["[Prix]", "89 €"])],
    ["a section the user removes", "Enlève la section des avis", changed(["<section><h2>Avis</h2><p>[Avis client]</p></section>", ""])],
    ["a colour", "Passe le vert en orange", changed(["#0f0", "#f80"])],
    ["a label worded another way", "Passe le vert en orange", changed(["[Prix]", "[Prix à indiquer]"])],
    ["a number, and a new title", "Mon numéro est le 02 123 45 67 et change le titre", changed(["[Votre numéro]", "02 123 45 67"], ["<b>Atelier</b>", "<b>Votre expert mobile</b>"])],
    ["sections in another order", "Mets les prix avant", changed(["<section><h2>Écran</h2><p>[Prix]</p></section>", ""], ["<section><h2>Avis", "<section><h2>Écran</h2><p>[Prix]</p></section><section><h2>Avis"])],
  ])("says nothing of %s", (_name, message, after) => {
    expect(fillsLabels(page(SHOP), page(after), message)).toBe(false);
  });

  it.each<[string, string, string]>([
    ["a price", "Passe le vert en orange", changed(["[Prix]", "49 €"])],
    ["a review", "Passe le vert en orange", changed(["[Avis client]", "Travail rapide, je recommande"])],
    ["a town", "Passe le vert en orange", changed(["[votre ville]", "Bruxelles"])],
    ["a price beside a number that was given", "Mon numéro est le 02 123 45 67", changed(["[Votre numéro]", "02 123 45 67"], ["[Prix]", "49 €"])],
  ])("finds %s that the user did not give", (_name, message, after) => {
    expect(fillsLabels(page(SHOP), page(after), message)).toBe(true);
  });
});

// The words of the first request are in every later check.
describe("fillsLabels in a chat that began with a real request", () => {
  const FIRST = "Fais un site pour mon atelier avec les avis des clients, je répare des téléphones et des consoles";
  const FIRST_EN = "Build a site for my phone repair shop with the reviews of the customers and the prices";
  it.each<[string, string, string]>([
    [FIRST, "Passe le vert en orange", changed(["[Avis client]", "Une équipe rapide et sérieuse pour mon téléphone"])],
    [FIRST, "Passe le vert en orange", changed(["[Avis client]", "Très content, je recommande cet atelier à tous"])],
    [FIRST, "Passe le vert en orange", changed(["[Horaires d&#39;ouverture]", "Ouvert tous les jours pour vous"])],
    [FIRST_EN, "Make the green orange", changed(["[Avis client]", "Great service and the staff fixed my phone in an hour"])],
    [FIRST, "Mon numéro est le 02 123 45 67", changed(["[Votre numéro]", "02 123 45 67"], ["[Prix]", "45 €"])],
  ])("finds what was made up (%#)", (first, message, after) => {
    expect(fillsLabels(page(SHOP), page(after), message, first)).toBe(true);
  });

  it.each<[string, string]>([
    ["My number is 02 123 45 67", changed(["[Votre numéro]", "Call us: 02 123 45 67"])],
    ["We are open every day and the screen costs 89 euros", changed(["[Horaires d&#39;ouverture]", "Open every day"], ["[Prix]", "89 €"])],
    ['Here is a review from Tom: "Great service and the staff fixed my phone in an hour"', changed(["[Avis client]", "Great service and the staff fixed my phone in an hour"])],
    ["Mon numéro est le 02 123 45 67", changed(["[Votre numéro]", "+32 2 123 45 67"])],
    ["Mon numéro est le 0475123456", changed(["[Votre numéro]", "0475 12 34 56"])],
    ["Ma TVA est BE0123456789", changed(["[Avis client]", "TVA BE 0123.456.789"])],
    ["Je suis à Namur", changed(["[votre ville]", "Namur"])],
    ["L'écran est à 89 euros et change le titre", changed(["[Prix]", "89 €"], ["Réparés à", "Votre expert mobile à"])],
    ["Ouvert du lundi au vendredi de 9h à 18h", changed(["[Horaires d&#39;ouverture]", "Du lundi au vendredi, 09:00 - 18:00"])],
    ["Avis de Léa : réparation rapide, je recommande", changed(["[Avis client]", "« Réparation rapide, je recommande » Léa"])],
  ])("says nothing of a fact that was given: %s", (message, after) => {
    expect(fillsLabels(page(SHOP), page(after), message, FIRST)).toBe(false);
  });
});

it("finds the last creation of the conversation, when it is a page", () => {
  const assistant = (content: string): ModelMessage => ({ role: "assistant", content });
  const document = '<quill-artifact>{"artifactVersion":1,"type":"document","title":"T","payload":{"markdown":"# Hi"}}</quill-artifact>';
  expect(pageInContext([assistant(answerOf("<p>1</p>")), assistant(answerOf("<p>2</p>")), assistant("Voilà")])?.payload.html).toBe("<p>2</p>");
  expect(pageInContext([assistant(answerOf("<p>1</p>")), assistant(document)])).toBeNull();
  expect(pageInContext([assistant(answerOf("<p>1</p>")), assistant("<quill-artifact>{broken</quill-artifact>")])).toBeNull();
  expect(pageInContext([assistant(answerOf("x".repeat(250_000)))])).toBeNull();
  expect(pageInContext([{ role: "user", content: answerOf("<p>1</p>") }])).toBeNull();
});

it("reads the page of an answer, with or without a sentence", () => {
  const withPrice = answerOf(changed(["[Prix]", "49 €"]));
  const chat = [
    { role: "user", content: "Fais un site pour mon atelier" },
    { role: "assistant", content: answerOf(SHOP) },
    { role: "user", content: "Passe le vert en orange" },
  ];
  expect(answerFillsLabels(page(SHOP), `Voici.\n${withPrice}\nFait.`, chat)).toBe(true);
  expect(answerFillsLabels(page(SHOP), answerOf(SHOP), chat)).toBe(false);
  expect(answerFillsLabels(page(SHOP), "Le prix est de 49 €.", chat)).toBe(false);
  // What was said before the page was made, such as "atelier", does not make a new text a given one.
  const review = answerOf(changed(["[Avis client]", "Super atelier"]));
  expect(answerFillsLabels(page(SHOP), review, chat)).toBe(true);
  expect(answerFillsLabels(page(SHOP), review, [...chat.slice(0, 2), { role: "user", content: "Mets l'avis : super atelier" }])).toBe(false);
});

it("keeps the remark out of what the model reads next", () => {
  const answer = answerOf(SHOP);
  const parts = [answer, PAGE_TO_CHECK_TEXT].map((text) => ({ type: "text", text }));
  expect(withoutNotices([{ role: "assistant", content: `${answer}\n\n${PAGE_TO_CHECK_TEXT}`, parts }])).toEqual([
    { role: "assistant", content: answer, parts: [{ type: "text", text: answer }] },
  ]);
});

it("reads the texts of a page, not its code nor its comments", () => {
  const html = (price: string) => `<!-- [Note] --><script>const a = "[Prix]"; if (1 < 2) b();</script><STYLE>.a{}</STYLE ><p title="x">${price}</p><!-- open <p>[Prix]</p>`;
  expect(fillsLabels(page(html("[Prix]")), page(html("49 €")), "Passe le vert en orange")).toBe(true);
  expect(fillsLabels(page(html("[Prix]")), page(html("49 €")), "L'écran coûte 49 €")).toBe(false);
});

it.each(["<", "< ", "<script ", "<script>", "<style>", "<!--", "<!-- --", "&#x1", "[", "[Aa", "[Prix] ", "0 ", "+1", "<p>a</p>", "<p>[Prix]</p>", "```json\n", "{"])(
  "reads a long page made of %j in a short time",
  (piece) => {
    const long = piece.repeat(Math.ceil(150_000 / piece.length));
    const start = performance.now();
    fillsLabels(page(`${long}<p>[Prix]</p>`), page(`${long}<p>49 €</p>`), long);
    pageInContext([{ role: "assistant", content: answerOf(long) }]);
    pageInContext([{ role: "assistant", content: `<quill-artifact>${long}</quill-artifact>` }]);
    // About 0.1 s here; a reading that goes back over the text takes several seconds.
    expect(performance.now() - start).toBeLessThan(1_500);
  },
);

it("compares two long pages in a short time", () => {
  const texts = (word: string) => Array.from({ length: 1_990 }, (_, index) => `<p>${word} ${index}</p>`).join("");
  const start = performance.now();
  expect(fillsLabels(page(`${texts("un")}<p>[Prix]</p>`), page(`${texts("deux")}<p>49 €</p>`), "Passe le vert en orange")).toBe(true);
  expect(performance.now() - start).toBeLessThan(1_500);
});
