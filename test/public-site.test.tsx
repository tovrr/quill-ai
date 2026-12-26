import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import DocsPage from "@/app/docs/page";
import GuidePage, { dynamicParams, generateMetadata, generateStaticParams } from "@/app/docs/[slug]/page";
import manifest from "@/app/manifest";
import sitemap from "@/app/sitemap";
import { heroText, PLACEHOLDERS, STARTER_PROMPTS } from "@/components/HeroInput";
import { ACTIVITY_ROWS } from "@/components/home/ActivityPreview";
import { HomeView } from "@/components/site/HomeView";
import { detectResearchIntent } from "@/lib/chat/research-intent";
import { GUIDES } from "@/lib/docs/guides";
import { describeAction } from "../integrations/claude-code/scripts/action.mjs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), notFound: () => { throw new Error("not found"); } }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));

const root = join(__dirname, "..");
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

describe("home: what the visitor sees of the product", () => {
  const html = renderToStaticMarkup(<HomeView locale="en" />);

  it("shows the agents' log before the chat, and links to Claude Code and the prices", () => {
    expect(html.indexOf("Agent activity")).toBeLessThan(html.indexOf('id="chat"'));
    expect(html).toContain('href="/docs/connect-claude-code"');
    expect(html.indexOf('href="/pricing"')).toBeLessThan(html.indexOf("<main"));
  });

  it("does not promise what the log leaves out, and offers the control of Claude Code with Pro only", () => {
    expect(html).not.toMatch(/every tool call|nothing runs unseen|content of your files|search_knowledge_base/i);
    expect(html).toContain("With Pro, approve the risky commands Nirlo recognises, or stop it before its next action.");
    expect(html).not.toMatch(/risky actions/);
  });

  it("lists what Claude Code sends, and keeps a sign-in link for phones", () => {
    expect(html).toContain("whether they worked and how long they took, a session identifier, the first line of commands, the lines of risky commands and their folder, file paths and web addresses.");
    expect(html).toMatch(/sm:hidden[^>]*>Already have an account\?.*?<a[^>]*href="\/login"/);
  });

  it("says on the French page only that the Claude Code guide is in English", () => {
    const note = "Le guide pour connecter Claude Code est en anglais.";
    expect(renderToStaticMarkup(<HomeView locale="fr" />)).toContain(note);
    expect(html).not.toContain(note);
  });

  it("marks every sample screen as an example", () => {
    expect(html.match(/>Example</g)).toHaveLength(3);
  });

  it("shows only actions the Claude Code plugin really reports", () => {
    for (const { action, detail, seconds, failed } of ACTIVITY_ROWS.filter((row) => row.where === "Claude Code")) {
      const input = action === "Bash" ? { command: detail } : { file_path: `/work/${detail}` };
      const event = {
        tool_name: action,
        tool_input: input,
        cwd: "/work",
        duration_ms: seconds * 1000,
        hook_event_name: failed ? "PostToolUseFailure" : "PostToolUse",
      };
      const sent = describeAction(event);
      expect(sent?.command ?? sent?.file).toBe(detail);
      expect(sent?.status).toBe(failed ? "failed" : "executed");
    }
  });

  it("offers a visitor without an account no example that needs a web search", () => {
    for (const locale of ["en", "fr"] as const) {
      for (const example of [...PLACEHOLDERS, ...STARTER_PROMPTS.map(({ prompt }) => prompt)]) {
        expect(detectResearchIntent(heroText(locale, example)), example).toBe(false);
      }
    }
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
