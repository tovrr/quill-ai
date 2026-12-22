import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";

describe("/privacy on stored files", () => {
  it("says what is stored and how it is deleted", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);
    expect(html).toContain("Images you generate are stored with the conversation they belong to and are deleted when you delete that conversation.");
    expect(html).toContain("Files you attach to a saved conversation are stored with it and are deleted when you delete that conversation.");
    expect(html).toContain("Your conversations are private unless you create a share link.");
    expect(html).not.toMatch(/processed transiently|not stored permanently/);
  });
});
