import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NirloBackdrop, NirloWordmark, QuillLogo } from "@/components/ui/QuillLogo";

describe("Nirlo logo", () => {
  it("names the wordmark for screen readers, since no text goes next to it", () => {
    const html = renderToStaticMarkup(<NirloWordmark height={26} />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Nirlo"');
  });

  it("hides the decorative versions", () => {
    for (const html of [renderToStaticMarkup(<QuillLogo />), renderToStaticMarkup(<NirloBackdrop />)]) {
      expect(html).toContain('aria-hidden="true"');
      expect(html).not.toContain("aria-label");
    }
  });
});
