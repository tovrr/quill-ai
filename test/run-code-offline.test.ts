import { afterEach, expect, it, vi } from "vitest";

const e2b = vi.hoisted(() => ({
  create: vi.fn(async () => ({
    runCode: async () => ({ logs: { stdout: ["1"], stderr: [] } }),
    kill: async () => {},
  })),
}));
vi.mock("@e2b/code-interpreter", () => ({ Sandbox: e2b }));

import { executeCode } from "@/lib/execution/service";

afterEach(() => vi.unstubAllEnvs());

it("runs code in a sandbox without internet access, like the local container", async () => {
  vi.stubEnv("EXECUTION_SERVICE_PROVIDER", "e2b");
  vi.stubEnv("E2B_API_KEY", "not-a-real-value");
  expect(await executeCode({ code: "print(1)", language: "python" })).toMatchObject({ ok: true, stdout: "1" });
  expect(e2b.create).toHaveBeenCalledWith(expect.objectContaining({ allowInternetAccess: false }));
});
