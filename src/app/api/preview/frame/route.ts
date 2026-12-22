import { PREVIEW_FRAME_HTML, PREVIEW_HEADERS } from "@/lib/preview-isolation";

/** The isolated, empty document of every preview iframe (see preview-isolation.ts). No data in it. */
export function GET() {
  return new Response(PREVIEW_FRAME_HTML, { headers: PREVIEW_HEADERS });
}
