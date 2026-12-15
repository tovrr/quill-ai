import { NextResponse } from "next/server";
import { loadFunnelReport } from "@/lib/observability/funnel";
import { hasMetricsToken } from "@/lib/observability/metrics-token";

export const dynamic = "force-dynamic";

/** Funnel counts for the owner. Protected by API_METRICS_TOKEN; returns counts only. */
export async function GET(req: Request) {
  if (!hasMetricsToken(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const report = await loadFunnelReport();
    return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[admin/funnel] report failed", error instanceof Error ? error.name : "unknown_error");
    return NextResponse.json({ error: "Funnel report is not available." }, { status: 503 });
  }
}
