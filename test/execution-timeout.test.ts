import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { executeCode, MAX_EXECUTION_TIMEOUT_MS } from "@/lib/execution/service";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => Response.json({ ok: true, stdout: "", stderr: "", exitCode: 0, durationMs: 1 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("EXECUTION_SERVICE_PROVIDER", "custom");
  vi.stubEnv("EXECUTION_SERVICE_URL", "https://exec.example.test");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const sentTimeout = () => JSON.parse(fetchMock.mock.calls[0][1].body).timeoutMs;

it.each([
  [3_600_000, MAX_EXECUTION_TIMEOUT_MS],
  [5_000, 5_000],
  [undefined, 15_000],
])("a requested timeout of %s ms runs with %s ms", async (timeoutMs, expected) => {
  await executeCode({ code: "print(1)", language: "python", timeoutMs });
  expect(sentTimeout()).toBe(expected);
  expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
});
