import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { anySectionFailed, loadSection } from "@/lib/settings/load-section";
import { SettingsLoadNotice } from "@/components/settings/SettingsLoadNotice";
import { normalizeRoute } from "@/lib/observability/error-reporting";

describe("loadSection", () => {
  it("returns the value and reports nothing when the read works", async () => {
    const report = vi.fn();
    const result = await loadSection("mcp", async () => ["server"], [], report);
    expect(result).toEqual({ value: ["server"], failed: false });
    expect(report).not.toHaveBeenCalled();
  });

  it("returns the fallback and reports the section when the read fails", async () => {
    const report = vi.fn();
    const error = new Error("oauth_secret_invalid_format");
    const result = await loadSection("github", () => Promise.reject(error), undefined, report);
    expect(result).toEqual({ value: undefined, failed: true });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0]).toMatchObject({ source: "request", routeType: "render", error });
  });

  it("puts the section in a path that survives route normalisation", async () => {
    const report = vi.fn();
    await loadSection("api-keys", () => Promise.reject(new Error("x")), [], report);
    expect(normalizeRoute(report.mock.calls[0][0].route)).toBe("/settings/api-keys");
  });

  it("catches a task that throws before returning a promise", async () => {
    const report = vi.fn();
    const result = await loadSection(
      "budget",
      () => {
        throw new Error("sync");
      },
      null,
      report,
    );
    expect(result).toEqual({ value: null, failed: true });
  });
});

describe("anySectionFailed", () => {
  it("is true only when one section failed", () => {
    expect(anySectionFailed([{ value: 1, failed: false }, { value: [], failed: false }])).toBe(false);
    expect(anySectionFailed([{ value: 1, failed: false }, { value: [], failed: true }])).toBe(true);
    expect(anySectionFailed([])).toBe(false);
  });
});

describe("SettingsLoadNotice", () => {
  it("renders nothing when every section loaded", () => {
    expect(renderToStaticMarkup(createElement(SettingsLoadNotice, { show: false }))).toBe("");
  });

  it("renders a status message when a section failed", () => {
    const html = renderToStaticMarkup(createElement(SettingsLoadNotice, { show: true }));
    expect(html).toContain('role="status"');
    expect(html).toContain("Some settings could not be loaded.");
  });
});
