import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/csp-report/route";
import {
  allowCspReport,
  MAX_REPORT_BYTES,
  MAX_VIOLATIONS_PER_REPORT,
  REPORTS_PER_MINUTE_PER_INSTANCE,
  REPORTS_PER_MINUTE_PER_IP,
} from "@/lib/observability/csp-report-limits";

let now = Date.now();

const send = (body: string, ip = "203.0.113.1") =>
  POST(new Request("http://localhost/api/csp-report", { method: "POST", body, headers: { "x-real-ip": ip } }));
const violation = { "csp-report": { "blocked-uri": "inline", "line-number": "x".repeat(5000) } };

beforeEach(() => {
  // A new minute for each test, so the counters start at zero.
  now += 120_000;
  vi.useFakeTimers({ now, toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const logLines = () =>
  [console.warn, console.log, console.info, console.error].reduce((n, fn) => n + vi.mocked(fn).mock.calls.length, 0);

describe("/api/csp-report", () => {
  it("logs a report, without a text where a number is expected", async () => {
    expect((await send(JSON.stringify(violation))).status).toBe(202);
    const logged = vi.mocked(console.warn).mock.calls.flat().join("\n");
    expect(logged).toContain("security.csp.violation");
    expect(logged).not.toContain("xxxxx");
  });

  it("cuts the request id and the address it logs", async () => {
    const long = "y".repeat(5000);
    const headers = { "x-request-id": long, "x-forwarded-for": long };
    const res = await POST(new Request("http://localhost/api/csp-report", { method: "POST", body: JSON.stringify(violation), headers }));
    expect(res.headers.get("x-request-id")).toHaveLength(100);
    const lines = [console.warn, console.log, console.info].flatMap((fn) => vi.mocked(fn).mock.calls.flat().map(String));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).toContain("y".repeat(100));
    expect(lines.join("\n")).not.toContain("y".repeat(101));
  });

  it("refuses a body over the size limit", async () => {
    expect((await send("x".repeat(MAX_REPORT_BYTES + 1))).status).toBe(413);
  });

  it("logs a limited number of violations per report", async () => {
    await send(JSON.stringify(Array.from({ length: 50 }, () => ({ body: { "blocked-uri": "inline" } }))));
    const line = vi.mocked(console.warn).mock.calls.flat().find((text) => String(text).includes("security.csp.violation"));
    expect(JSON.parse(String(line)).violations).toHaveLength(MAX_VIOLATIONS_PER_REPORT);
  });

  it("stops writing to the logs once an address is over its limit", async () => {
    for (let i = 0; i < REPORTS_PER_MINUTE_PER_IP; i += 1) await send("{}");
    const before = logLines();
    expect((await send("{}")).status).toBe(429);
    expect(logLines()).toBe(before);
    expect((await send("{}", "203.0.113.2")).status).toBe(202);
  });

  it("has a limit for all addresses together, and starts again after a minute", () => {
    for (let i = 0; i < REPORTS_PER_MINUTE_PER_INSTANCE; i += 1) expect(allowCspReport(`ip-${i}`)).toBe(true);
    expect(allowCspReport("another")).toBe(false);
    vi.setSystemTime(now + 60_000);
    expect(allowCspReport("another")).toBe(true);
  });
});
