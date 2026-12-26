import { NextResponse } from "next/server";
import { logApiCompletion, withRequestHeaders, type createApiRequestContext } from "@/lib/observability/logging";

/**
 * The MCP and Skills pages say "coming soon", so the server adds, changes and connects nothing
 * either. Listing, removing and revoking what was saved before stay open.
 * Set an entry to `true` in the pull request that opens its page.
 */
export const EXTENSIONS_OPEN: { mcp: boolean; skills: boolean } = { mcp: false, skills: false };

/** The answer of a closed route to a signed-in person. */
export function notAvailableYet(context: ReturnType<typeof createApiRequestContext>) {
  logApiCompletion(context, { status: 404, error: "not_available_yet" });
  return withRequestHeaders(NextResponse.json({ error: "Not found" }, { status: 404 }), context.requestId);
}
