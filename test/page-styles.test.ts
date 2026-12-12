import { describe, expect, it } from "vitest";
import { PAGE_BASELINE_STYLE, pageHasOwnStyles, withPreviewBaseline } from "@/lib/builder/page-styles";
import { analyzeArtifactQuality, UNSTYLED_PAGE_MAX_SCORE, type BuilderArtifact } from "@/lib/builder/artifacts";

// The page reported in issue #124: Tailwind classes, a CDN link, no CSS of its own.
const UNSTYLED_PAGE = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="https://cdn.example.com/tailwind.min.css"><title>BeanBox</title></head>
<body><nav class="flex gap-4"><a href="#features">Features</a><a href="#how">How It Works</a><a href="#pricing">Pricing</a><a href="#signup">Sign Up</a></nav>
<section id="hero" class="py-20 text-center"><h1 class="text-5xl font-bold">BeanBox</h1><a class="btn" href="#signup">Get started</a>
<svg viewBox="0 0 800 400"><rect width="800" height="400" fill="#ccc"/></svg></section>
<section id="pricing" class="grid">Pricing</section><section class="testimonials">Testimonial</section></body></html>`;

const STYLED_PAGE = UNSTYLED_PAGE.replace("</head>", "<style>body{font-family:system-ui} h1{font-size:3rem}</style></head>");

function page(html: string): BuilderArtifact {
  return { artifactVersion: 1, type: "page", title: "BeanBox", payload: { html } } as BuilderArtifact;
}

describe("pageHasOwnStyles", () => {
  it("rejects a page styled only with utility classes and an external stylesheet", () => {
    expect(pageHasOwnStyles(UNSTYLED_PAGE)).toBe(false);
  });

  it("rejects an empty or comment-only <style> block", () => {
    expect(pageHasOwnStyles("<style></style><h1>x</h1>")).toBe(false);
    expect(pageHasOwnStyles("<style>/* todo */</style><h1>x</h1>")).toBe(false);
  });

  it("accepts a real <style> block", () => {
    expect(pageHasOwnStyles(STYLED_PAGE)).toBe(true);
  });

  it("accepts a page styled with enough inline style attributes, not with one", () => {
    const one = '<h1 style="color:red">x</h1>';
    expect(pageHasOwnStyles(one)).toBe(false);
    expect(pageHasOwnStyles(one.repeat(5))).toBe(true);
  });
});

describe("analyzeArtifactQuality for pages", () => {
  it("caps an unstyled page below the builder's retry threshold (72 by default)", () => {
    const quality = analyzeArtifactQuality(page(UNSTYLED_PAGE));
    expect(quality.score).toBeLessThanOrEqual(UNSTYLED_PAGE_MAX_SCORE);
    expect(quality.score).toBeLessThan(72);
    expect(quality.issues.join(" ")).toMatch(/inline <style>/);
  });

  it("does not cap the same page once it has its own CSS", () => {
    expect(analyzeArtifactQuality(page(STYLED_PAGE)).score).toBeGreaterThan(UNSTYLED_PAGE_MAX_SCORE);
  });
});

describe("withPreviewBaseline", () => {
  it("adds the baseline styles at the start of <head> for an unstyled page", () => {
    const out = withPreviewBaseline(UNSTYLED_PAGE);
    expect(out).toContain(PAGE_BASELINE_STYLE);
    expect(out.indexOf("quill-baseline")).toBeLessThan(out.indexOf("<title>"));
  });

  it("prepends the baseline when there is no <head>", () => {
    expect(withPreviewBaseline("<h1>Hi</h1>").startsWith(PAGE_BASELINE_STYLE)).toBe(true);
  });

  it("leaves a styled page untouched", () => {
    expect(withPreviewBaseline(STYLED_PAGE)).toBe(STYLED_PAGE);
  });

  it("keeps SVGs without width/height to a bounded size", () => {
    expect(PAGE_BASELINE_STYLE).toMatch(/svg:not\(\[width\]\):not\(\[height\]\)\s*\{[^}]*max-height/);
  });
});
