import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { executeCode, getExecutionBackend, isExecutionAvailable } from "@/lib/execution/service";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("the agent API holds the MCP route and the activity log route only", () => {
  expect(readdirSync(join(process.cwd(), "src/app/api/agent"))).toEqual(["actions", "mcp"]);
});

const guide = (name: string) =>
  readFileSync(join(process.cwd(), "src/lib/integrations", name, "SKILL.md"), "utf8");

it.each([
  ["hermes-skill", ["/api/agent/mcp"]],
  ["openclaw-skill", ["/api/agent/mcp", "/api/missions/ingest"]],
])("the %s guide names only routes that exist", (name, expected) => {
  const routes = [...guide(name).matchAll(/\/api\/[a-z/-]+/g)].map(([route]) => route);
  expect(new Set(routes)).toEqual(new Set(expected));
});

it("the Hermes guide gives a setup that Hermes reads", () => {
  const text = guide("hermes-skill");
  // Hermes installs a skill by the name and description of its front matter.
  expect(text).toMatch(/^---\nname: nirlo-inbox\ndescription: \S.*\n/);
  // It takes a map of servers and ignores a list without an error.
  expect(text).toContain(
    [
      "mcp_servers:",
      "  nirlo:",
      '    url: "https://nirlo.app/api/agent/mcp"',
      "    headers:",
      '      Authorization: "Bearer ${NIRLO_API_KEY}"',
    ].join("\n"),
  );
  // Commands that Hermes does not have, and the former product name.
  expect(text).not.toMatch(/hermes skill |hermes reload|acp_registry|Quill/);
});

it("openclaw is not a code execution provider", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("EXECUTION_SERVICE_PROVIDER", "openclaw");
  vi.stubEnv("OPENCLAW_GATEWAY_URL", "https://agent.example.test");
  vi.stubEnv("NIRLO_SANDBOX_CONTAINER_ENABLED", "false");
  vi.stubEnv("QUILL_SANDBOX_CONTAINER_ENABLED", "false");

  expect(isExecutionAvailable()).toBe(false);
  expect(getExecutionBackend()).toBe("disabled");
  expect((await executeCode({ code: "print(1)", language: "python" })).ok).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});
