/**
 * Isolation of generated pages (Canvas preview, saved artifacts, React preview).
 *
 * A `srcdoc` or `blob:` document inherits the Content-Security-Policy of the page that creates
 * it, so under the site's nonce policy (src/proxy.ts) none of its scripts run. Generated HTML is
 * therefore written into a small document served by `/api/preview/frame`, which has a policy of
 * its own: inline scripts run, but the document has an opaque origin (no cookies, no storage but
 * the one in memory that the frame gives it, no access to the parent page) and `connect-src 'none'` blocks fetch, XHR and WebSocket.
 *
 * What the policy allows, and nothing else:
 * - scripts: inline, eval, blob:, and files from unpkg.com and esm.sh (Babel and React);
 * - styles: inline and Google Fonts; fonts: data: and Google Fonts;
 * - images and media: data: and blob: only, so a page cannot send data out in an image address.
 * Remote images, frames, forms, pop-ups, storage and every other request are blocked. The hosts
 * above still see the addresses that a page asks them for.
 *
 * A document's policy does not cover its own navigation: the policy of the document that embeds it
 * does. The app therefore embeds `/api/preview/shell`, a fixed document of ours, which embeds the
 * frame: the generated page answers to the shell's `frame-src`, not to the wider one that the site
 * needs for Live Preview. The shell only passes the messages below between the app and the frame.
 */

/** Exact `sandbox` value of every iframe that holds a generated page. Never add `allow-same-origin`. */
export const PREVIEW_SANDBOX = "allow-scripts";

/** What the app embeds. Never embed PREVIEW_FRAME_PATH directly. */
export const PREVIEW_SHELL_PATH = "/api/preview/shell";
export const PREVIEW_FRAME_PATH = "/api/preview/frame";

/** Sent by the frame once it listens, answered by the app with a PREVIEW_HTML_MESSAGE. */
export const PREVIEW_READY_MESSAGE = "nirlo-preview-ready";
export const PREVIEW_HTML_MESSAGE = "nirlo-preview-html";
/** Sent by the frame when the page has an error. The page can send it too: its text is never trusted. */
export const PREVIEW_ERROR_MESSAGE = "nirlo-preview-error";

/** The error that `frame` sent, or null: any other window can send the same message. */
export function previewErrorOf(event: Pick<MessageEvent, "source" | "data">, frame: Window | null | undefined): unknown {
  return frame && event.source === frame && event.data?.type === PREVIEW_ERROR_MESSAGE ? event.data.error : null;
}

/** unpkg and esm.sh serve Babel and React to the React preview (react-preview-html.ts). */
export const PREVIEW_CSP = [
  // Applies the sandbox even when the document is opened outside our iframe.
  `sandbox ${PREVIEW_SANDBOX}`,
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob: https://unpkg.com https://esm.sh",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src data: https://fonts.gstatic.com",
  "img-src data: blob:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");

/** Headers of any response that carries generated HTML. */
export const PREVIEW_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": PREVIEW_CSP,
  "Cache-Control": "no-store",
};

/** The empty document: waits for the HTML from the app that embeds it, then becomes that page. */
export const PREVIEW_FRAME_HTML = `<!doctype html>
<html>
  <head><meta charset="UTF-8" /><title>Preview</title></head>
  <body>
    <script>
      (function () {
        // location.origin is the site's; the document's own origin is opaque ("null").
        var appOrigin = location.origin;
        var app = window.parent;
        function report(error) {
          app.postMessage({ type: "${PREVIEW_ERROR_MESSAGE}", error: String(error).slice(0, 2000) }, appOrigin);
        }
        // The browser refuses its storage to this document, and an app that reads it would not start.
        // The app gets one of its own, forgotten with the page: nothing of the site is in it.
        function keepInMemory(name) {
          var has = Object.prototype.hasOwnProperty;
          var methods = {
            getItem: function (key) { return has.call(this, key) ? this[key] : null; },
            setItem: function (key, value) { this[key] = String(value); },
            removeItem: function (key) { delete this[key]; },
            clear: function () { Object.keys(this).forEach(this.removeItem, this); },
            key: function (index) { return Object.keys(this)[index] || null; },
          };
          Object.defineProperty(methods, "length", { get: function () { return Object.keys(this).length; } });
          Object.defineProperty(window, name, { configurable: true, value: Object.create(methods) });
        }
        // The browser opens no box of its own here, and a button that only calls one looks broken. The
        // text shows in the page. A question is answered yes, or with the text it suggests: nothing outlives the preview.
        function showMessage(text) {
          if (!document.body) {
            document.addEventListener("DOMContentLoaded", function () { showMessage(text); }, { once: true });
            return;
          }
          var box = document.createElement("div");
          box.setAttribute("role", "status");
          box.style.cssText = "position:fixed;z-index:2147483647;top:16px;left:50%;transform:translateX(-50%);max-width:min(90vw,420px);box-sizing:border-box;padding:12px 16px;border-radius:10px;background:#18181b;color:#fff;font:14px/1.5 system-ui,sans-serif;white-space:pre-wrap;box-shadow:0 8px 30px rgba(0,0,0,.35);cursor:pointer";
          box.textContent = String(text).slice(0, 500);
          var last = document.querySelector("[data-nirlo-message]");
          if (last) last.remove();
          box.setAttribute("data-nirlo-message", "");
          box.onclick = function () { box.remove(); };
          document.body.appendChild(box);
          setTimeout(function () { box.remove(); }, 5000);
        }
        function receive(event) {
          if (event.source !== window.parent || event.origin !== appOrigin) return;
          var data = event.data;
          if (!data || data.type !== "${PREVIEW_HTML_MESSAGE}" || typeof data.html !== "string") return;
          window.removeEventListener("message", receive);
          document.open();
          // After open(), which removes every listener, and before the page's own scripts.
          window.addEventListener("error", function (event) {
            // An error of the browser itself (storage refused) leaves event.message empty.
            report((event.error && event.error.message) || event.message);
          });
          window.addEventListener("unhandledrejection", function (event) {
            report((event.reason && event.reason.message) || event.reason);
          });
          keepInMemory("localStorage");
          keepInMemory("sessionStorage");
          window.alert = function (text) { showMessage(text === undefined ? "" : text); };
          window.confirm = function (text) { showMessage(text === undefined ? "" : text); return true; };
          window.prompt = function (text, suggested) { showMessage(text === undefined ? "" : text); return suggested === undefined ? null : String(suggested); };
          document.write(data.html);
          document.close();
          document.addEventListener("click", submitWithoutNavigation);
          document.addEventListener("click", keepLinkInPage);
        }
        // Without "allow-forms" the browser drops a submit before its event fires. Fire the event
        // for the page's own handler; nothing is ever sent. Not covered: Enter in a form that has
        // no submit button, and form.requestSubmit().
        function submitWithoutNavigation(event) {
          if (event.defaultPrevented || !(event.target instanceof Element)) return;
          var button = event.target.closest("button, input[type=submit], input[type=image]");
          if (!button || !button.form || (button.tagName === "BUTTON" && button.type !== "submit")) return;
          event.preventDefault();
          if (!button.form.noValidate && !button.formNoValidate && !button.form.reportValidity()) return;
          button.form.dispatchEvent(
            new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: button }),
          );
        }
        // The preview is one page: a link to a section scrolls to it ("/#prices" too), and any other
        // link does nothing. Followed, it would replace the page with the site or a blocked address.
        function keepLinkInPage(event) {
          if (event.defaultPrevented || !(event.target instanceof Element)) return;
          var link = event.target.closest("a[href], area[href]");
          if (!link) return;
          var href = link.getAttribute("href").trim();
          if (/^javascript:/i.test(href) || (href.charAt(0) === "#" && !link.getAttribute("target"))) return;
          event.preventDefault();
          if (!URL.canParse(href, location.href)) return;
          var url = new URL(href, location.href);
          // Not location.hash: setting the hash the page already has does not scroll.
          if (url.origin === appOrigin && url.hash) location.href = url.hash;
        }
        window.addEventListener("message", receive);
        window.parent.postMessage({ type: "${PREVIEW_READY_MESSAGE}" }, appOrigin);
      })();
    </script>
  </body>
</html>`;

/** The shell runs its own inline script and may only embed the site. Keep `frame-src` at 'self'. */
export const PREVIEW_SHELL_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "frame-src 'self'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ].join("; "),
  "Cache-Control": "no-store",
};

/** Holds the frame, and passes on "ready" and an error's text (frame to app) and the HTML (app to frame), nothing else. */
export const PREVIEW_SHELL_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <title>Preview</title>
    <style>
      html, body { margin: 0; height: 100%; overflow: hidden; }
      iframe { display: block; width: 100%; height: 100%; border: 0; }
    </style>
    <script>
      (function () {
        var appOrigin = location.origin;
        // Registered before the frame exists, so its "ready" is never missed.
        window.addEventListener("message", function (event) {
          var data = event.data;
          var frame = window.frames[0];
          if (!data || !frame) return;
          if (event.source === frame && data.type === "${PREVIEW_READY_MESSAGE}") {
            window.parent.postMessage({ type: "${PREVIEW_READY_MESSAGE}" }, appOrigin);
          } else if (event.source === frame && data.type === "${PREVIEW_ERROR_MESSAGE}" && typeof data.error === "string") {
            window.parent.postMessage({ type: "${PREVIEW_ERROR_MESSAGE}", error: data.error.slice(0, 2000) }, appOrigin);
          } else if (
            event.source === window.parent &&
            event.origin === appOrigin &&
            data.type === "${PREVIEW_HTML_MESSAGE}" &&
            typeof data.html === "string"
          ) {
            // The frame has an opaque origin, so no target origin can be named.
            frame.postMessage({ type: "${PREVIEW_HTML_MESSAGE}", html: data.html }, "*");
          }
        });
      })();
    </script>
  </head>
  <body>
    <iframe src="${PREVIEW_FRAME_PATH}" sandbox="${PREVIEW_SANDBOX}" title="Preview"></iframe>
  </body>
</html>`;

/** The app's side of the handshake: gives the HTML to `frame` (the shell) when, and only when, it says it is ready. */
export function answerPreviewReady(
  event: Pick<MessageEvent, "source" | "data">,
  frame: Pick<Window, "postMessage"> | null | undefined,
  html: string,
): void {
  if (!frame || event.source !== frame) return;
  if ((event.data as { type?: unknown } | null)?.type !== PREVIEW_READY_MESSAGE) return;
  // Any origin: the shell is ours, and it only gets its own HTML.
  frame.postMessage({ type: PREVIEW_HTML_MESSAGE, html }, "*");
}
