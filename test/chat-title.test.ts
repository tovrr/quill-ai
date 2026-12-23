import { describe, expect, it } from "vitest";
import { chatTitleToSave, UNNAMED_CHAT_TITLE } from "@/lib/chat/chat-title";
import { FR } from "@/lib/i18n/fr";
import { translate } from "@/lib/i18n/translate";

describe.each([
  ["English", translate(null, UNNAMED_CHAT_TITLE)],
  ["French", translate(FR, UNNAMED_CHAT_TITLE)],
])("the title saved after an edit, on a page in %s", (_language, shownUnnamed) => {
  const save = (draft: string, current: string) => chatTitleToSave({ draft, current, shownUnnamed });

  it("is not saved for an unnamed chat left as it is", () => {
    for (const draft of [shownUnnamed, ` ${shownUnnamed} `, "", "  "]) expect(save(draft, UNNAMED_CHAT_TITLE)).toBeNull();
  });

  it("is the name typed, with single spaces", () => {
    expect(save("  My   trip ", UNNAMED_CHAT_TITLE)).toBe("My trip");
    expect(save("Work", "My trip")).toBe("Work");
  });

  it("is not saved for a name left as it is", () => {
    expect(save("My trip ", "My trip")).toBeNull();
  });

  it("goes back to the unnamed title, never to its translation", () => {
    for (const draft of ["", shownUnnamed]) expect(save(draft, "My trip")).toBe(UNNAMED_CHAT_TITLE);
  });
});

it("shows the unnamed title in French", () => {
  expect(translate(FR, UNNAMED_CHAT_TITLE)).toBe("Nouveau chat");
});
