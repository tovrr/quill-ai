import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DocsPage from "@/app/docs/page";
import GuidePage, { dynamicParams, generateMetadata, generateStaticParams } from "@/app/docs/[slug]/page";
import manifest from "@/app/manifest";
import sitemap from "@/app/sitemap";
import { ControlPreview } from "@/components/home/ControlPreview";
import { GUIDES } from "@/lib/docs/guides";

const root = join(__dirname, "..");
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

describe("home: the screens of what the user controls", () => {
  const html = renderToStaticMarkup(<ControlPreview />);

  it("shows the three validated texts", () => {
    for (const title of ["Nothing runs unseen.", "Every tool call is logged.", "Usage has a limit."]) {
      expect(html).toContain(title);
    }
  });

  it("points only to images that exist, one per theme", () => {
    const files = [...html.matchAll(/src="(\/home\/[^"]+)"/g)].map((match) => match[1]);
    expect(files).toHaveLength(6);
    for (const file of files) expect(existsSync(join(root, "public", file)), file).toBe(true);
  });
});

describe("docs", () => {
  it("lists every guide with a link, and nothing that is still to come", () => {
    const html = renderToStaticMarkup(<DocsPage />);
    for (const { slug } of GUIDES) expect(html).toContain(`href="/docs/${slug}"`);
    expect(html).not.toContain("Coming soon");
  });

  it("renders each guide with its title and description", async () => {
    expect(generateStaticParams()).toEqual(GUIDES.map(({ slug }) => ({ slug })));
    for (const guide of GUIDES) {
      const html = renderToStaticMarkup(await GuidePage(params(guide.slug)));
      for (const block of guide.blocks) expect(html).toContain(`>${block.heading}</h2>`);
      const metadata = await generateMetadata(params(guide.slug));
      expect(metadata.description).toBe(guide.desc);
      expect(metadata.openGraph).toMatchObject({ title: metadata.title, url: `https://nirlo.app/docs/${guide.slug}` });
    }
  });

  it("answers 404 for a guide that does not exist", async () => {
    expect(dynamicParams).toBe(false);
    await expect(GuidePage(params("nope"))).rejects.toThrow();
  });

  it("puts the guides in the sitemap", () => {
    const urls = sitemap().map((entry) => entry.url);
    for (const { slug } of GUIDES) expect(urls.some((url) => url.endsWith(`/docs/${slug}`))).toBe(true);
  });
});

describe("no promise of local models until a user can connect one", () => {
  it("is absent from the public pages", () => {
    const pages = [
      "src/app/layout.tsx",
      "src/app/page.tsx",
      "src/app/about/page.tsx",
      "src/app/pricing/page.tsx",
      ...readdirSync(join(root, "src/components/site")).map((file) => `src/components/site/${file}`),
      "src/lib/i18n/site-fr.ts",
      "src/app/terms/page.tsx",
      "src/lib/social-image.tsx",
      ...readdirSync(join(root, "src/components/home")).map((file) => `src/components/home/${file}`),
    ];
    for (const page of pages) {
      expect(readFileSync(join(root, page), "utf8"), page).not.toMatch(/cloud (\+|and|et) local|local models?\b|local LLM|modèles? loca/i);
    }
    expect(manifest().description).not.toMatch(/local/i);
  });
});
