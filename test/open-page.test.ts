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

it("finds the last creation of the conversation, when it is a page", () => {
  const assistant = (content: string): ModelMessage => ({ role: "assistant", content });
  const document = '<quill-artifact>{"artifactVersion":1,"type":"document","title":"T","payload":{"markdown":"# Hi"}}</quill-artifact>';
  expect(pageInContext([assistant(answerOf("<p>1</p>")), assistant(answerOf("<p>2</p>")), assistant("Voilà")])?.payload.html).toBe("<p>2</p>");
  expect(pageInContext([assistant(answerOf("<p>1</p>")), assistant(document)])).toBeNull();
  expect(pageInContext([{ role: "user", content: answerOf("<p>1</p>") }])).toBeNull();
});

it("reads the page of an answer, with or without a sentence", () => {
  const withPrice = answerOf(changed(["[Prix]", "49 €"]));
  expect(answerFillsLabels(page(SHOP), `Voici.\n${withPrice}\nFait.`, "Passe le vert en orange")).toBe(true);
  expect(answerFillsLabels(page(SHOP), answerOf(SHOP), "Passe le vert en orange")).toBe(false);
  expect(answerFillsLabels(page(SHOP), "Le prix est de 49 €.", "Passe le vert en orange")).toBe(false);
});

it("keeps the remark out of what the model reads next", () => {
  const answer = answerOf(SHOP);
  const parts = [answer, PAGE_TO_CHECK_TEXT].map((text) => ({ type: "text", text }));
  expect(withoutNotices([{ role: "assistant", content: `${answer}\n\n${PAGE_TO_CHECK_TEXT}`, parts }])).toEqual([
    { role: "assistant", content: answer, parts: [{ type: "text", text: answer }] },
  ]);
});
