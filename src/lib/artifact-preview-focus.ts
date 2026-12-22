/**
 * Where the focus goes when the preview of Artifact History opens or closes. On a phone the preview
 * and the list replace each other, so the focus would be lost with the hidden button. When the list
 * stays on screen, opening leaves the focus where it is (`null`).
 */
export function focusAfterPreviewChange({
  previewOpen,
  listHidden,
  hasOpener,
}: {
  previewOpen: boolean;
  listHidden: boolean;
  /** An item of the list has been opened since the page loaded. */
  hasOpener: boolean;
}): "close-button" | "opener" | null {
  if (!hasOpener) return null;
  if (!previewOpen) return "opener";
  return listHidden ? "close-button" : null;
}
