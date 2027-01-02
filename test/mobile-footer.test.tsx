import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Copyright } from "@/components/site/Copyright";
import { MobileFooter } from "@/components/site/MobileFooter";

const html = (props: Parameters<typeof MobileFooter>[0]) => renderToStaticMarkup(<MobileFooter {...props} />);

describe("the footer on a phone", () => {
  afterEach(() => vi.useRealTimers());

  it("changes the year by itself", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T12:00:00Z"));
    expect(renderToStaticMarkup(<Copyright />)).toBe("© 2026 Nirlo");
    vi.setSystemTime(new Date("2027-01-01T12:00:00Z"));
    expect(renderToStaticMarkup(<Copyright />)).toBe("© 2027 Nirlo");
  });

  it("ends on a call to action on the home page only", () => {
    expect(html({ locale: "en", page: "/" })).toContain("Keep an eye on your agents.");
    expect(html({ locale: "fr", page: "/" })).toContain("Gardez un œil sur vos agents.");
    for (const page of ["/about", "/pricing", "/security", "/download", "/changelog"] as const) expect(html({ locale: "en", page })).not.toContain("/login");
  });

  it("does not link a page to itself, and keeps every other link", () => {
    const pages = ["/about", "/pricing", "/security", "/download", "/changelog"] as const;
    for (const page of pages) {
      const links = [...html({ locale: "en", page }).matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
      expect(links).not.toContain(page);
      expect(links).toEqual(expect.arrayContaining(["/docs", "/privacy", "/terms", `/fr${page}`, ...pages.filter((other) => other !== page)]));
    }
  });

  it("tells a French reader, aloud too, which pages are in English", () => {
    expect(html({ locale: "fr", page: "/" }).match(/\(en anglais\)/g)).toHaveLength(3);
    expect(html({ locale: "en", page: "/" })).not.toContain("(in English)");
  });
});
