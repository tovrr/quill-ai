import { NextResponse } from "next/server";

/**
 * Small HTML page shown in the system browser during the Android sign-in (finish and the App
 * Link fallback). No script: a meta refresh opens the link, and the button does the same if the
 * browser asks for a tap. The sign-in code can be in the page, so it is never cached, framed or
 * sent as a referrer.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function mobileAuthPage({
  title,
  body,
  link,
  status,
}: {
  title: string;
  body: string;
  link?: string;
  status: number;
}): NextResponse {
  const href = link ? escapeHtml(link) : "";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${link ? `<meta http-equiv="refresh" content="0;url=${href}">` : ""}
<meta name="robots" content="noindex"><title>${escapeHtml(title)} — Nirlo</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:Canvas;color:CanvasText;text-align:center;padding:24px;box-sizing:border-box}main{max-width:320px}h1{font-size:1.25rem;margin:0 0 8px}p{margin:0 0 24px;opacity:.75;line-height:1.5}a{display:inline-flex;align-items:center;min-height:44px;padding:0 20px;border-radius:12px;border:1px solid currentColor;color:inherit;text-decoration:none}</style>
</head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p>${link ? `<a href="${href}">Open Nirlo</a>` : ""}</main></body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
    },
  });
}
