import { PREVIEW_SHELL_HEADERS, PREVIEW_SHELL_HTML } from "@/lib/preview-isolation";

/** The fixed document that holds the preview frame (see preview-isolation.ts). No data in it. */
export function GET() {
  return new Response(PREVIEW_SHELL_HTML, { headers: PREVIEW_SHELL_HEADERS });
}
