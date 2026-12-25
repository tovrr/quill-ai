import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import McpPage from "@/app/mcp/page";
import SkillsPage from "@/app/skills/page";
import { LocaleProvider } from "@/components/LocaleProvider";
import { SavedMcpServers } from "@/components/settings/SavedMcpServers";
import { FR } from "@/lib/i18n/fr";

vi.mock("next/navigation", () => ({ usePathname: () => "/skills", useRouter: () => ({ push: vi.fn() }) }));

const inFrench = (node: ReactNode) => renderToStaticMarkup(<LocaleProvider messages={FR}>{node}</LocaleProvider>);

describe.each([
  ["Skills", <SkillsPage key="skills" />, "Skills are coming soon", "Les skills arrivent bientôt"],
  ["MCP", <McpPage key="mcp" />, "The MCP catalog is coming soon", "Le catalogue MCP arrive bientôt"],
])("the %s page", (_name, page, english, french) => {
  it("says that it is not ready, and offers nothing to set up", () => {
    const html = renderToStaticMarkup(page);
    expect(html).toContain(english);
    expect(html).not.toMatch(/Install|Add Server|Built-in/);
  });

  it("says so in French", () => {
    expect(inFrench(page)).toContain(french);
  });
});

describe("MCP servers saved before", () => {
  it("can still be removed", () => {
    const servers = [{ id: "1", name: "GitHub", url: "https://example.com/mcp" }];
    const html = renderToStaticMarkup(<SavedMcpServers servers={servers} onRemoved={vi.fn()} />);
    expect(html).toContain("GitHub");
    expect(html).toContain(">Remove</button>");
  });

  it("show nothing when there are none", () => {
    expect(renderToStaticMarkup(<SavedMcpServers servers={[]} onRemoved={vi.fn()} />)).toBe("");
  });
});
