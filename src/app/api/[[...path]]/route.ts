import { NextResponse } from "next/server";

/**
 * Any /api path without a route of its own answers with JSON, like the rest of the API, and not
 * with the HTML 404 page. src/proxy.ts counts on it: it skips /api.
 */
function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

export {
  notFound as GET,
  notFound as POST,
  notFound as PUT,
  notFound as PATCH,
  notFound as DELETE,
  notFound as OPTIONS,
};
