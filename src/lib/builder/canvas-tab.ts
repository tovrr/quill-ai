// "Open in new tab" for a generated page. A blob: document would take the site's origin and its
// script policy: none of the page's scripts would run. The tab is a page of ours instead
// (/canvas-preview), which asks the Canvas for the HTML and runs it in the isolated PreviewFrame.

export const CANVAS_TAB_PATH = "/canvas-preview";
export const CANVAS_TAB_READY = "nirlo-canvas-tab-ready";
export const CANVAS_TAB_PAGE = "nirlo-canvas-tab-page";

export interface CanvasTabPage {
  html: string;
  chatId?: string;
}

// Kept while the tab is open, so that reloading it works as long as the Canvas's own tab is there.
const openTabs = new Map<Window, CanvasTabPage>();

function sendPage(event: MessageEvent) {
  const tab = event.source as Window | null;
  const page = tab && openTabs.get(tab);
  if (!page || event.origin !== window.location.origin || event.data?.type !== CANVAS_TAB_READY) return;
  tab.postMessage({ type: CANVAS_TAB_PAGE, page }, window.location.origin);
}

export function openCanvasTab(page: CanvasTabPage): void {
  for (const tab of openTabs.keys()) if (tab.closed) openTabs.delete(tab);
  const tab = window.open(CANVAS_TAB_PATH, "_blank");
  if (!tab) return;
  openTabs.set(tab, page);
  window.addEventListener("message", sendPage);
}

/** The tab's side: the page in this message, or null when it is not the Canvas's answer. */
export function readCanvasTabPage(
  event: Pick<MessageEvent, "source" | "origin" | "data">,
  opener: unknown,
  origin: string,
): CanvasTabPage | null {
  if (!opener || event.source !== opener || event.origin !== origin) return null;
  if (event.data?.type !== CANVAS_TAB_PAGE || typeof event.data.page?.html !== "string") return null;
  return event.data.page as CanvasTabPage;
}
