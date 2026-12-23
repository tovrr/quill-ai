import { describe, expect, it } from "vitest";
import { focusAfterPreviewChange } from "@/lib/artifact-preview-focus";

describe("focus in Artifact History", () => {
  it("moves to the close button when the preview hides the list", () => {
    expect(focusAfterPreviewChange({ previewOpen: true, listHidden: true, hasOpener: true })).toBe("close-button");
  });

  it("goes back to the opened item when the preview closes", () => {
    for (const listHidden of [true, false]) {
      expect(focusAfterPreviewChange({ previewOpen: false, listHidden, hasOpener: true })).toBe("opener");
    }
  });

  it("stays in the list when the list is still on screen", () => {
    expect(focusAfterPreviewChange({ previewOpen: true, listHidden: false, hasOpener: true })).toBeNull();
  });

  it("does not move when the page loads", () => {
    expect(focusAfterPreviewChange({ previewOpen: false, listHidden: false, hasOpener: false })).toBeNull();
  });
});
