import type { ModelMessage } from "ai";
import { describe, expect, it, vi } from "vitest";
import type { PageArtifact } from "@/lib/builder/artifacts";
import { fillsLabels } from "@/lib/builder/fact-labels";
import { createPageCheck, PAGE_NOT_CHANGED_TEXT, pageInContext, withPageCheck } from "@/lib/builder/open-page";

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
  ])("lets through %s", (_name, message, after) => {
    expect(fillsLabels(page(SHOP), page(after), message)).toBe(false);
  });

  it.each<[string, string, string]>([
    ["a price", "Passe le vert en orange", changed(["[Prix]", "49 €"])],
    ["a review", "Passe le vert en orange", changed(["[Avis client]", "Travail rapide, je recommande"])],
    ["a town", "Passe le vert en orange", changed(["[votre ville]", "Bruxelles"])],
    ["a price beside a number that was given", "Mon numéro est le 02 123 45 67", changed(["[Votre numéro]", "02 123 45 67"], ["[Prix]", "49 €"])],
  ])("refuses %s that the user did not give", (_name, message, after) => {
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

describe("withPageCheck", () => {
  const run = async (answer: string, message: string, size = 7, end = "text-end") => {
    const onRefused = vi.fn();
    const pieces = answer.match(new RegExp(`[\\s\\S]{1,${size}}`, "g")) ?? [];
    const chunks = [{ type: "text-start", id: "0" }, ...pieces.map((delta) => ({ type: "text-delta", id: "0", delta })), { type: end, id: "0" }];
    const source = new ReadableStream<{ type: string } & Record<string, unknown>>({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    });
    const out: ({ type: string } & Record<string, unknown>)[] = [];
    const reader = withPageCheck(source, createPageCheck(page(SHOP), message, onRefused)).getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) out.push(next.value);
    const deltas = out.filter((chunk) => chunk.type === "text-delta").map((chunk) => String(chunk.delta));
    return { text: deltas.join(""), deltas, last: out.at(-1)?.type, refusals: onRefused.mock.calls.length };
  };

  it("sends an ordinary answer as it comes", async () => {
    const answer = "Pour un <b>site</b>, 3 < 4 et <quill.";
    const { text, deltas } = await run(answer, "Comment je mets ce site en ligne ?");
    expect(text).toBe(answer);
    expect(deltas.length).toBeGreaterThan(3);
  });

  it.each([1, 7, 5000])("sends a good page whole, and its sentence (pieces of %i)", async (size) => {
    const answer = `Voici.\n${answerOf(changed(["#0f0", "#f80"]))}\nLe vert est orange.`;
    expect(await run(answer, "Passe le vert en orange", size)).toMatchObject({ text: answer, refusals: 0 });
  });

  it.each([1, 7, 5000])("sends the notice in place of a page with a made-up price (pieces of %i)", async (size) => {
    const answer = `Voici.\n${answerOf(changed(["[Prix]", "49 €"]))}\nC'est fait.`;
    expect(await run(answer, "Passe le vert en orange", size)).toMatchObject({ text: `Voici.\n${PAGE_NOT_CHANGED_TEXT}`, refusals: 1 });
  });

  it("sends what was written of an answer that is cut", async () => {
    const half = answerOf(SHOP).slice(0, 120);
    expect(await run(half, "Passe le vert en orange", 7, "abort")).toMatchObject({ text: half, last: "abort" });
  });
});
