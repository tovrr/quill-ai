import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LivePreview } from "@/lib/builder/live-preview";
import { CanvasPanel } from "@/components/agent/CanvasPanel";
import { TaskInput } from "@/components/agent/TaskInput";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

vi.mock("next/navigation", () => ({
  usePathname: () => "/skills",
  useParams: () => ({ id: "unknown" }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
// The menu shows nothing before the session is read: print the size that the page asks for.
vi.mock("@/components/layout/AccountMenu", () => ({
  AccountMenu: ({ compact }: { compact?: boolean | string }) => <i data-account={String(compact ?? "full")} />,
}));

const classesOf = (html: string, tag: string) =>
  html.match(new RegExp(`<${tag}[^>]*class="([^"]*)"`))?.[1].split(/\s+/) ?? [];

const PAGES: [string, () => Promise<{ default: ComponentType }>][] = [
  ["/skills", () => import("@/app/skills/page")],
  ["/mcp", () => import("@/app/mcp/page")],
  ["/workspace", () => import("@/app/workspace/page")],
  ["/artifacts", () => import("@/app/artifacts/page")],
  ["/missions", () => import("@/app/missions/page")],
  ["/missions/[id]", () => import("@/app/missions/[id]/page")],
  ["/templates", () => import("@/app/templates/page")],
];

describe.each(PAGES)("%s on a phone", (_path, load) => {
  it("keeps room for its title and shows the main tabs", async () => {
    const { default: Page } = await load();
    const html = renderToStaticMarkup(<Page />);
    expect(html).toContain('data-account="below-lg"');
    expect(html).toMatch(/<nav aria-label="Main" class="pb-safe [^"]*md:hidden/);
  });
});

describe("text fields on a touch screen", () => {
  // Safari on iPhone zooms into a field whose text is smaller than 16px.
  it("are 16px, whatever size the page gives them for a mouse", () => {
    for (const className of [undefined, "text-xs", "text-sm sm:text-base"]) {
      expect(classesOf(renderToStaticMarkup(<Input className={className} />), "input")).toContain("pointer-coarse:text-base");
      expect(classesOf(renderToStaticMarkup(<Textarea className={className} />), "textarea")).toContain(
        "pointer-coarse:text-base",
      );
    }
  });

  it("include the message box of the chat", () => {
    const html = renderToStaticMarkup(<TaskInput onSend={vi.fn()} mode="auto" onModeChange={vi.fn()} />);
    expect(classesOf(html, "textarea")).toContain("pointer-coarse:text-base");
  });
});

describe("Canvas on a phone", () => {
  const html = renderToStaticMarkup(<CanvasPanel content="<!doctype html><h1>Bakery</h1>" onClose={vi.fn()} />);
  const bar = html.slice(html.indexOf("md:hidden shrink-0 border-t"));

  it("has Preview and Code once, in the bar below", () => {
    expect(html).toMatch(/class="[^"]*hidden md:block[^"]*"[^>]*><div role="tablist"/);
    expect(bar).toMatch(/>Preview<.*>Code<.*>Copy<.*>Save</s);
  });

  it("starts the Live Preview of a Next.js project from the bar below, and of nothing else", () => {
    const files = { "app/page.tsx": "export default () => null", "package.json": "{}" };
    const project = `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "nextjs-bundle", payload: { files } } })}</quill-artifact>`;
    const barOf = (livePreview: LivePreview) => {
      const panel = renderToStaticMarkup(<CanvasPanel content={project} onClose={vi.fn()} livePreview={livePreview} />);
      return panel.slice(panel.indexOf("md:hidden shrink-0 border-t"));
    };
    expect(barOf({ status: "idle" })).toMatch(/>Live Preview<.*>Copy<.*>Save</s);
    expect(barOf({ status: "ready", url: "https://preview.example" })).toContain(">Reload Preview<");
    expect(barOf({ status: "booting" })).toMatch(/<button[^>]* disabled=""[^>]*>Booting…</);
    expect(bar).not.toContain("Live Preview");
  });

  it("closes from the header only", () => {
    expect(html.match(/aria-label="Close canvas"/g)).toHaveLength(1);
    expect(bar).not.toContain("Close");
  });
});
