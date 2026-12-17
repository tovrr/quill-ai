/**
 * A readiness failure is "expected" (logged, not alerted on) only when the model provider is the
 * sole check that is not ok: a provider outage is outside our control. A database outage or a
 * missing auth setting is our own failure and must still be reported.
 */
export function isProviderOnlyReadinessFailure(checks: ReadonlyArray<{ name: string; status: string }>): boolean {
  const failing = checks.filter((check) => check.status !== "ok");
  return failing.length > 0 && failing.every((check) => check.name === "provider");
}
