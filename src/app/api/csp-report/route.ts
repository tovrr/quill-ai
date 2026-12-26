import { NextResponse } from "next/server";
import {
  createApiRequestContext,
  logApiCompletion,
  logApiStart,
  withRequestHeaders,
} from "@/lib/observability/logging";
import { allowCspReport, MAX_REPORT_BYTES, MAX_VIOLATIONS_PER_REPORT, readTextCapped } from "@/lib/observability/csp-report-limits";

export const dynamic = "force-dynamic";

type ReportObject = Record<string, unknown>;

type CspEnvelope = {
  "csp-report"?: ReportObject;
};

function toSafeString(value: unknown, maxLen = 300): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.length > maxLen ? `${value.slice(0, maxLen)}...` : value;
}

function toSafeNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function summarizeViolation(report: ReportObject): ReportObject {
  return {
    documentUri: toSafeString(report["document-uri"]),
    referrer: toSafeString(report.referrer),
    effectiveDirective: toSafeString(report["effective-directive"]),
    violatedDirective: toSafeString(report["violated-directive"]),
    blockedUri: toSafeString(report["blocked-uri"]),
    sourceFile: toSafeString(report["source-file"]),
    lineNumber: toSafeNumber(report["line-number"]),
    columnNumber: toSafeNumber(report["column-number"]),
    statusCode: toSafeNumber(report["status-code"]),
  };
}

function extractViolationSummaries(payload: unknown): ReportObject[] {
  if (Array.isArray(payload)) {
    return payload
      .map((entry) => {
        if (entry && typeof entry === "object") {
          const body = (entry as ReportObject).body;
          if (body && typeof body === "object") return summarizeViolation(body as ReportObject);
        }
        return undefined;
      })
      .filter((item): item is ReportObject => Boolean(item));
  }

  if (payload && typeof payload === "object") {
    const record = payload as CspEnvelope;
    if (record["csp-report"] && typeof record["csp-report"] === "object") {
      return [summarizeViolation(record["csp-report"])];
    }
  }

  return [];
}

export async function POST(req: Request) {
  const context = createApiRequestContext(req, "/api/csp-report");
  // Before any log line: a refused report must not write to the logs.
  if (!allowCspReport(context.ip)) {
    await req.body?.cancel().catch(() => {});
    return withRequestHeaders(new NextResponse(null, { status: 429, headers: { "Retry-After": "60" } }), context.requestId);
  }
  logApiStart(context);

  try {
    const rawBody = await readTextCapped(req, MAX_REPORT_BYTES);
    if (rawBody === null) {
      const tooLarge = NextResponse.json({ error: "Report too large" }, { status: 413 });
      logApiCompletion(context, { status: 413, error: "report_too_large" });
      return withRequestHeaders(tooLarge, context.requestId);
    }
    if (!rawBody) {
      const emptyRes = NextResponse.json({ ok: true, received: 0 }, { status: 202 });
      logApiCompletion(context, { status: 202 });
      return withRequestHeaders(emptyRes, context.requestId);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      const badReq = NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
      logApiCompletion(context, { status: 400, error: "invalid_json" });
      return withRequestHeaders(badReq, context.requestId);
    }

    const violations = extractViolationSummaries(parsed);

    if (violations.length > 0) {
      console.warn(
        JSON.stringify({
          event: "security.csp.violation",
          route: context.route,
          requestId: context.requestId,
          ip: context.ip,
          count: violations.length,
          violations: violations.slice(0, MAX_VIOLATIONS_PER_REPORT),
        })
      );
    }

    const res = NextResponse.json({ ok: true, received: violations.length }, { status: 202 });
    logApiCompletion(context, { status: 202 });
    return withRequestHeaders(res, context.requestId);
  } catch {
    const errorRes = NextResponse.json({ error: "Failed to process CSP report" }, { status: 500 });
    logApiCompletion(context, { status: 500, error: "csp_report_processing_failed" });
    return withRequestHeaders(errorRes, context.requestId);
  }
}
