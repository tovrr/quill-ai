import { afterEach, describe, expect, it, vi } from "vitest";

import { describeErrorForLog } from "@/lib/autopilot/errors";
import { embedText } from "@/lib/rag/embed";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const loggedFailure = async () => describeErrorForLog(await embedText("Hello").catch((err: unknown) => err));

describe("the log line of a failed embedding", () => {
  it.each([401, 429, 503])("names the HTTP status %i", async (status) => {
    vi.stubEnv("OPENAI_API_KEY", "test");
    vi.stubGlobal("fetch", async () => new Response("raw provider text", { status }));
    expect(await loggedFailure()).toEqual({ errorName: "Error", errorCode: String(status) });
  });

  it("names a missing key", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(await loggedFailure()).toEqual({ errorName: "Error", errorCode: "missing_api_key" });
  });
});
