import { describe, expect, it } from "vitest";
import { MCP_REGISTRY } from "@/lib/extensions/mcp-registry";

describe("MCP catalogue", () => {
  it("lists only servers that a bearer or basic token can reach", () => {
    const hosts = MCP_REGISTRY.map((entry) => new URL(entry.url).host);
    // OAuth-only servers: connecting with the catalogue's auth types always fails.
    expect(hosts).not.toContain("mcp.slack.com");
    expect(hosts).not.toContain("mcp.notion.com");
    for (const entry of MCP_REGISTRY) {
      expect(entry.url.startsWith("https://"), entry.id).toBe(true);
      expect(entry.authType === "bearer" || entry.authType === "none" || entry.authType === "basic").toBe(true);
    }
  });
});
