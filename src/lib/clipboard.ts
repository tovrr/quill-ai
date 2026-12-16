/**
 * Copy text to the clipboard, wherever Quill runs.
 *
 * In the Android app (mobile/, Capacitor) the page is a WebView where
 * `navigator.clipboard.writeText` can fail, so the native Clipboard plugin that Capacitor
 * injects into the page is tried first. Then the web Clipboard API, then the old
 * `execCommand("copy")` on a hidden textarea. Returns whether one of them worked, so the
 * caller only says "Copied" when it is true.
 */

type CapacitorClipboard = { write: (options: { string: string }) => Promise<void> };

function nativeClipboard(): CapacitorClipboard | null {
  if (typeof window === "undefined") return null;
  const capacitor = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { Clipboard?: CapacitorClipboard } };
    }
  ).Capacitor;
  if (!capacitor?.isNativePlatform?.()) return null;
  const plugin = capacitor.Plugins?.Clipboard;
  return plugin && typeof plugin.write === "function" ? plugin : null;
}

function legacyCopy(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  try {
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(area);
  }
}

export async function copyText(text: string): Promise<boolean> {
  const native = nativeClipboard();
  if (native) {
    try {
      await native.write({ string: text });
      return true;
    } catch {
      // fall through to the web APIs
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the legacy path
    }
  }
  return legacyCopy(text);
}
