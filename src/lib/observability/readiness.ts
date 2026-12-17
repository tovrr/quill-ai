type Check = { name: string; status: string; details?: string };

/**
 * True when the provider check failed because of our own configuration: no provider key set, a
 * probe the provider refused with 401/403 (a missing or rejected key), or a Google probe refused
 * with 400 (Google answers 400 API_KEY_INVALID to an invalid key).
 */
function isProviderConfigFailure(check: Check): boolean {
  const details = check.details ?? "";
  return (
    details === "missing_provider_env" ||
    /_(401|403)(_|$)/.test(details) ||
    /google_(?:probe_failed_)?400(_|$)/.test(details)
  );
}

/**
 * A readiness failure is "expected" (logged, not alerted on) only when the model provider is the
 * sole check that is not ok and the cause is the provider itself (outage, timeout, 5xx). A
 * database outage, a missing auth setting, or a missing or rejected provider key is our own
 * failure and must still be reported.
 */
export function isProviderOnlyReadinessFailure(checks: ReadonlyArray<Check>): boolean {
  const failing = checks.filter((check) => check.status !== "ok");
  return failing.length > 0 && failing.every((check) => check.name === "provider" && !isProviderConfigFailure(check));
}
