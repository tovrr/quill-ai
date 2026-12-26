import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { executeCode, getExecutionBackend, isExecutionAvailable } from "@/lib/execution/service";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("the agent API holds the MCP route and the routes of an external agent only", () => {
  expect(readdirSync(join(process.cwd(), "src/app/api/agent"))).toEqual(["actions", "check", "mcp"]);
});

const guide = (path: string) => readFileSync(join(process.cwd(), "src/lib/integrations", path), "utf8");

it.each([
  ["hermes-skill/README.md", ["/api/agent/mcp"]],
  ["openclaw-skill/SKILL.md", ["/api/agent/mcp", "/api/missions/ingest"]],
])("the %s guide names only routes that exist", (name, expected) => {
  const routes = [...guide(name).matchAll(/\/api\/[a-z/-]+/g)].map(([route]) => route);
  expect(new Set(routes)).toEqual(new Set(expected));
});

it("the Hermes guide gives a setup that Hermes reads", () => {
  const setup = guide("hermes-skill/README.md");
  // Hermes takes a map of servers and ignores a list without an error.
  expect(setup).toContain(
    [
      "mcp_servers:",
      "  nirlo:",
      '    url: "https://nirlo.app/api/agent/mcp"',
      "    headers:",
      '      Authorization: "Bearer ${NIRLO_API_KEY}"',
    ].join("\n"),
  );
  // Hermes renamed its reload commands between versions; a new session works in all of them.
  expect(setup).toContain("start a new Hermes session");
  expect(setup).not.toMatch(/\/reload/);
  // Commands that Hermes does not have, and the former product name.
  expect(setup).not.toMatch(/hermes skill |hermes reload|acp_registry|Quill/);
});

it("the Hermes skill can be installed", () => {
  const skill = guide("hermes-skill/SKILL.md");
  // Hermes takes the name and the description from the front matter.
  expect(skill).toMatch(/^---\nname: nirlo-inbox\ndescription: \S.*\n/);
  // Its security scan refuses a skill that names its key file. The setup stays in README.md.
  expect(skill).not.toMatch(/\.hermes|API_KEY|Quill/);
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
