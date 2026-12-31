import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: null as null | { user: { id: string } },
  createPreviewSandbox: vi.fn(),
  stopOlderPreviews: vi.fn(),
  stopPreview: vi.fn(),
  after: vi.fn(),
  canUsePaidModes: true,
}));

vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: async () => mocks.session } } }));
vi.mock("@/lib/auth/entitlements", () => ({
  resolveUserEntitlements: async () => ({ canUsePaidModes: mocks.canUsePaidModes }),
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: mocks.after,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/execution/service", async (importOriginal) => ({
  previewProjectKey: (await importOriginal<typeof import("@/lib/execution/service")>()).previewProjectKey,
  createPreviewSandbox: mocks.createPreviewSandbox,
  stopOlderPreviews: mocks.stopOlderPreviews,
  stopPreview: mocks.stopPreview,
  isPreviewSandboxAvailable: () => true,
  E2B_PREVIEW_TEMPLATES: { "nextjs-bundle": "code-interpreter-v1", node: "base" },
}));

import { allowPreviewHost } from "@/lib/execution/next-preview";
import { FAILED_START_SECONDS } from "@/lib/builder/auto-run";
import { DELETE, maxDuration, POST } from "@/app/api/sandbox/preview/route";

type StartRequest = { projectKey?: string; onMachine: () => Promise<boolean> };
const RESULT = { ok: true, sbxId: "sbx", previewUrl: "https://preview.example.test" };
const FILES = { "package.json": "{}" };
const send = (extra: object = {}) =>
  POST(
    new Request("http://localhost/api/sandbox/preview", {
      method: "POST",
      body: JSON.stringify({ artifactType: "nextjs-bundle", files: FILES, ...extra }),
    }),
  );

let user = 0;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.canUsePaidModes = true;
  // A new user per test: the counters live in memory for the whole file.
  mocks.session = { user: { id: `preview-user-${++user}` } };
  // As the service does: the machine first, then the count.
  mocks.createPreviewSandbox.mockImplementation(async (request: StartRequest) =>
    (await request.onMachine()) ? RESULT : { ok: false, error: "refused" },
  );
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

it("answers 401 without a session and starts nothing", async () => {
  mocks.session = null;
  expect((await send()).status).toBe(401);
  expect(mocks.createPreviewSandbox).not.toHaveBeenCalled();
});

it("starts with the command and port of the server, whatever the request says", async () => {
  expect((await send({ startCommand: "echo other", port: 22 })).status).toBe(200);
  expect(mocks.createPreviewSandbox).toHaveBeenCalledWith({
    template: "code-interpreter-v1",
    files: FILES,
    images: {},
    prepareFiles: allowPreviewHost,
    startCommand: "npm install --legacy-peer-deps && npm run dev",
    port: 3000,
    readyTimeoutMs: 70_000,
    projectKey: undefined,
    onMachine: expect.any(Function),
  });
});

it("stops at the daily quota of the user", async () => {
  vi.stubEnv("SANDBOX_DAILY_PREVIEWS", "2");
  expect((await send()).status).toBe(200);
  expect((await send()).status).toBe(200);
  const refused = await send();
  expect(refused.status).toBe(429);
  expect(await refused.json()).toEqual({ error: "Daily live preview limit reached (2/day)." });
  expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(mocks.createPreviewSandbox).toHaveBeenCalledTimes(2);
});

it("starts one preview at a time, then accepts the next", async () => {
  let finish!: (value: typeof RESULT) => void;
  mocks.createPreviewSandbox.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const first = send();
  await vi.waitFor(() => expect(mocks.createPreviewSandbox).toHaveBeenCalledTimes(1));

  const second = await send();
  expect(second.status).toBe(429);
  expect(await second.json()).toEqual({ error: "Another live preview is still starting. Please retry in a moment." });

  finish(RESULT);
  expect((await first).status).toBe(200);
  expect((await send()).status).toBe(200);
});

it("refuses files over 4 MB in total without using the quota", async () => {
  vi.stubEnv("SANDBOX_DAILY_PREVIEWS", "1");
  expect((await send({ files: { "a.txt": "é".repeat(2_000_001) } })).status).toBe(400);
  expect((await send()).status).toBe(200);
});

it("starts by itself for a paid account only; the button stays for everyone", async () => {
  mocks.canUsePaidModes = false;
  expect((await send({ auto: true })).status).toBe(403);
  expect(mocks.createPreviewSandbox).not.toHaveBeenCalled();
  expect((await send()).status).toBe(200);
  mocks.canUsePaidModes = true;
  expect((await send({ auto: true })).status).toBe(200);
});

it("counts a failed start for as long as the route may last", () => {
  expect(FAILED_START_SECONDS).toBe(maxDuration);
});

const BUSY = { ok: false, error: "busy", isBusy: true };

it("does not count a start that E2B refuses", async () => {
  vi.stubEnv("SANDBOX_DAILY_PREVIEWS", "1");
  for (let i = 0; i < 3; i++) {
    mocks.createPreviewSandbox.mockResolvedValueOnce(BUSY);
    const busy = await send();
    expect(busy.status).toBe(503);
    expect(await busy.json()).toEqual({ error: "busy" });
  }
  expect((await send()).status).toBe(200);
  expect((await send()).status).toBe(429);
});

it("counts a start whose project fails", async () => {
  vi.stubEnv("SANDBOX_DAILY_PREVIEWS", "1");
  mocks.createPreviewSandbox.mockImplementationOnce(async (request: StartRequest) => {
    await request.onMachine();
    return { ok: false, error: "failed", codeError: "Error: x" };
  });
  expect((await send()).status).toBe(502);
  expect((await send()).status).toBe(429);
});

it("answers 429 when another start took the last one of the day after the first check", async () => {
  vi.stubEnv("SANDBOX_DAILY_PREVIEWS", "1");
  const { checkRateLimit } = await import("@/lib/observability/rate-limit");
  mocks.createPreviewSandbox.mockImplementationOnce(async (request: StartRequest) => {
    await checkRateLimit({
      key: `sandbox:preview:daily:user:${mocks.session!.user.id}`,
      max: 1,
      windowMs: 24 * 60 * 60 * 1000,
    });
    return (await request.onMachine()) ? RESULT : { ok: false, error: "refused" };
  });
  const refused = await send({ chatId: "chat-1" });
  expect(refused.status).toBe(429);
  expect(await refused.json()).toEqual({ error: "Daily live preview limit reached (1/day)." });
  expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(mocks.after).not.toHaveBeenCalled();
});

it("stops the older previews after the answer, and only when the new one is ready", async () => {
  expect((await send({ chatId: "chat-1" })).status).toBe(200);
  expect(mocks.stopOlderPreviews).not.toHaveBeenCalled();
  mocks.after.mock.calls[0][0]();
  expect(mocks.stopOlderPreviews).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f]{64}$/), "sbx");

  mocks.after.mockClear();
  await send();
  mocks.createPreviewSandbox.mockResolvedValueOnce(BUSY);
  await send({ chatId: "chat-1" });
  mocks.createPreviewSandbox.mockResolvedValueOnce({ ok: false, error: "failed" });
  await send({ chatId: "chat-1" });
  expect(mocks.after).not.toHaveBeenCalled();
});

it("names the project by the user of the session and the chat", async () => {
  const keyOf = async (extra: object) => {
    mocks.createPreviewSandbox.mockClear();
    await send(extra);
    return (mocks.createPreviewSandbox.mock.calls[0][0] as StartRequest).projectKey;
  };
  const mine = await keyOf({ chatId: "chat-1" });
  expect(mine).toMatch(/^[0-9a-f]{64}$/);
  expect(await keyOf({ chatId: "chat-1", userId: "someone-else" })).toBe(mine);
  expect(await keyOf({ chatId: "chat-2" })).not.toBe(mine);
  // Another user for each: four starts a minute.
  mocks.session = { user: { id: `preview-user-${++user}` } };
  expect(await keyOf({ chatId: "chat-1" })).not.toBe(mine);
  for (const chatId of [undefined, "", 3, { a: 1 }]) {
    mocks.session = { user: { id: `preview-user-${++user}` } };
    expect(await keyOf({ chatId })).toBeUndefined();
  }
});

it("asks E2B four times a minute at most for one user, and starts again the next minute", async () => {
  vi.useFakeTimers();
  try {
    mocks.createPreviewSandbox.mockResolvedValue(BUSY);
    for (let i = 0; i < 4; i++) expect((await send()).status).toBe(503);
    const refused = await send();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "Too many requests. Please retry shortly." });
    expect(mocks.createPreviewSandbox).toHaveBeenCalledTimes(4);

    const first = mocks.session;
    mocks.session = { user: { id: `preview-user-${++user}` } };
    expect((await send()).status).toBe(503);
    mocks.session = first;
    vi.advanceTimersByTime(60_001);
    expect((await send()).status).toBe(503);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the words of E2B out of the answer", async () => {
  mocks.createPreviewSandbox.mockResolvedValueOnce({ ok: false, error: "ours", detail: "402: team-secret" });
  const response = await send();
  expect(await response.text()).toBe('{"error":"ours"}');
});

it("gives a free account five previews a day, and never more than the others", async () => {
  vi.useFakeTimers();
  try {
    const startsOf = async (canUsePaidModes: boolean) => {
      mocks.session = { user: { id: `preview-user-${++user}` } };
      mocks.canUsePaidModes = canUsePaidModes;
      let started = 0;
      while ((await send()).status === 200) {
        started += 1;
        vi.advanceTimersByTime(20_000);
      }
      return started;
    };
    expect(await startsOf(false)).toBe(5);
    expect(await startsOf(true)).toBe(20);
    vi.stubEnv("SANDBOX_DAILY_PREVIEWS_FREE", "2");
    expect(await startsOf(false)).toBe(2);
    vi.stubEnv("SANDBOX_DAILY_PREVIEWS", "1");
    expect(await startsOf(false)).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

describe("a preview that its user closes", () => {
  const stop = (body: unknown) =>
    DELETE(new Request("http://localhost/api/sandbox/preview", { method: "DELETE", body: JSON.stringify(body) }));

  it("is stopped under the key of the session, whatever user the request names", async () => {
    await send({ chatId: "chat-1" });
    const { projectKey } = mocks.createPreviewSandbox.mock.calls[0][0] as StartRequest;
    expect((await stop({ sbxId: "sbx-1", chatId: "chat-1", userId: "other" })).status).toBe(204);
    expect(mocks.stopPreview).toHaveBeenCalledWith(projectKey, "sbx-1");
  });

  it("needs a session, a chat and a plain id", async () => {
    for (const body of [null, {}, { sbxId: "sbx" }, { chatId: "chat-1" }, { sbxId: "../x", chatId: "c" }, { sbxId: 3, chatId: "c" }]) {
      expect((await stop(body)).status).toBe(400);
    }
    mocks.session = null;
    expect((await stop({ sbxId: "sbx", chatId: "chat-1" })).status).toBe(401);
    expect(mocks.stopPreview).not.toHaveBeenCalled();
  });

  it("is asked thirty times a minute at most", async () => {
    for (let i = 0; i < 30; i++) expect((await stop({ sbxId: "sbx", chatId: "c" })).status).toBe(204);
    expect((await stop({ sbxId: "sbx", chatId: "c" })).status).toBe(429);
  });
});
