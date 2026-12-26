/**
 * Limits of /api/csp-report, which browsers call without a session. The counters stay in the
 * memory of the server instance on purpose: a report must not cost a database write.
 * So they hold per instance: with several instances, the total can be higher.
 */
export const MAX_REPORT_BYTES = 16 * 1024;
export const MAX_VIOLATIONS_PER_REPORT = 10;
export const REPORTS_PER_MINUTE_PER_IP = 30;
export const REPORTS_PER_MINUTE_PER_INSTANCE = 120;

const WINDOW_MS = 60_000;

let windowStart = 0;
let total = 0;
const perIp = new Map<string, number>();

/** Counts one report; false when this address, or the whole instance, is over its limit. */
export function allowCspReport(ip: string, now = Date.now()): boolean {
  if (now - windowStart >= WINDOW_MS) {
    windowStart = now;
    total = 0;
    perIp.clear();
  }
  const count = perIp.get(ip) ?? 0;
  // `total` only grows on accepted reports, so `perIp` never holds more entries than its limit.
  if (total >= REPORTS_PER_MINUTE_PER_INSTANCE || count >= REPORTS_PER_MINUTE_PER_IP) return false;
  total += 1;
  perIp.set(ip, count + 1);
  return true;
}

/** The body as text, or null once it passes `maxBytes`; the rest is not read. */
export async function readTextCapped(req: Request, maxBytes: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}
