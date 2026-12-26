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

it("the agent guides name only routes that exist", () => {
  for (const guide of ["hermes-skill", "openclaw-skill"]) {
    const text = readFileSync(join(process.cwd(), "src/lib/integrations", guide, "SKILL.md"), "utf8");
    const routes = [...text.matchAll(/\/api\/[a-z/-]+/g)].map(([route]) => route);
    expect(new Set(routes)).toEqual(new Set(["/api/agent/mcp", "/api/missions/ingest"]));
  }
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
