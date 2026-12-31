import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generateBuilderPrompt, templateChatPath, templateRequest, templates } from "@/lib/builder/templates";
import { detectBuildIntent } from "@/lib/chat/build-intent";
import { FR } from "@/lib/i18n/fr";
import { translate, type Translate } from "@/lib/i18n/translate";

const english: Translate = (message, values) => translate(null, message, values);
const french: Translate = (message, values) => translate(FR, message, values);
const cases = templates.flatMap((template) => [
  [template.id, "English", template, english] as const,
  [template.id, "French", template, french] as const,
]);

describe("choosing a template", () => {
  it.each(cases)("opens the chat with the request of %s in %s", (_id, _language, template, t) => {
    const url = new URL(templateChatPath(template, t), "https://nirlo.app");
    expect(url.pathname).toBe("/agent");
    expect(url.searchParams.get("draft")).toBe(templateRequest(template, t));
    // Only written in the message box: nothing is sent before the person presses Send.
    expect(url.searchParams.has("q")).toBe(false);
  });

  it.each(cases)("asks for a page: %s in %s", (_id, _language, template, t) => {
    expect(detectBuildIntent(templateRequest(template, t))).toBe(true);
  });

  it("lists the sections in the language of the app", () => {
    expect(templateRequest(templates[0])).toMatch(/Sections: Hero Section, Features Grid, .*Footer\.$/);
    expect(templateRequest(templates[0], french)).toMatch(/Sections\u00a0: Bannière d’accueil, .*Pied de page\.$/);
  });
});

describe("the page templates", () => {
  it("claim no rating and no popularity: nobody has rated them", () => {
    const shown = ["src/components/templates/TemplateGallery.tsx", "src/lib/builder/templates.ts", "src/app/api/templates/route.ts"];
    for (const file of shown) expect(readFileSync(file, "utf8")).not.toMatch(/popularity|popular templates|StarIcon/i);
  });

  it("ask for no made-up figure, review or price", () => {
    const [saas, , , shop] = templates.map((template) => generateBuilderPrompt(template));
    expect(saas).toContain("[Customer quote]");
    expect(saas).toContain("[Price]");
    expect(shop).toContain("[Customer review]");
    expect(shop).toContain("[Price]");
    expect(saas + shop).not.toMatch(/impressive|most popular|social proof/i);
  });
});
