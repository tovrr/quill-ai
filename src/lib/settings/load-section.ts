import type { ServerErrorInput } from "@/lib/observability/error-reporting";

export type LoadedSection<T> = { value: T; failed: boolean };

type ReportError = (input: ServerErrorInput) => void;

/**
 * Loads one section of /settings. A failed read is reported (masked, see error-reporting.ts) and
 * replaced by the fallback, so one broken section does not turn the whole page into a 500.
 *
 * The section goes in the path (`/settings/github`), not in a fragment: `normalizeRoute` keeps
 * the pathname only, and the log must say which read failed.
 */
export async function loadSection<T>(
  section: string,
  task: () => Promise<T>,
  fallback: T,
  report: ReportError,
): Promise<LoadedSection<T>> {
  try {
    return { value: await task(), failed: false };
  } catch (error) {
    report({ source: "request", route: `/settings/${section}`, routeType: "render", error });
    return { value: fallback, failed: true };
  }
}

export function anySectionFailed(sections: readonly LoadedSection<unknown>[]): boolean {
  return sections.some((section) => section.failed);
}
