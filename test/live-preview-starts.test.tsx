import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasPanel } from "@/components/agent/CanvasPanel";
import { CLOSED_CANVAS_SECONDS, PREVIEW_LIFETIME_SECONDS } from "@/lib/builder/auto-run";
import { createLivePreviews, type LivePreviewView } from "@/lib/builder/live-preview";

type Answer = { sbxId?: string; previewUrl?: string; error?: string; codeError?: string };

const BROKEN: Answer = { error: "Preview sandbox failed.", codeError: "Module not found: uuid" };
/** The server keeps one place for each user until a start ends. */
let running = 0;
let refused = 0;
const stopped: unknown[] = [];
const answers: { end: (answer: Answer | Error) => Promise<void>; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  answers.length = 0;
  stopped.length = 0;
  running = 0;
  refused = 0;
  vi.stubGlobal("fetch", (_url: string, init: { method: string; body: string; keepalive?: boolean }) =>
    new Promise((resolve, reject) => {
      if (init.method === "DELETE") {
        expect(init.keepalive).toBe(true);
        stopped.push(JSON.parse(init.body));
        resolve({ ok: true });
        return;
      }
      if (running > 0) {
        refused += 1;
        resolve({ ok: false, json: async () => ({ error: "Another live preview is still starting." }) });
        return;
      }
      running += 1;
      answers.push({
        body: JSON.parse(init.body),
        end: async (answer) => {
          running -= 1;
          if (answer instanceof Error) reject(answer);
          else resolve({ ok: Boolean(answer.previewUrl), json: async () => answer });
          await new Promise((done) => setTimeout(done, 0));
        },
      });
    }),
  );
});

afterEach(() => expect(refused).toBe(0));

/** The page: every call of `show` is one render, with what changed since the last one. */
function openPage(first: Partial<LivePreviewView> = {}) {
  let time = 0;
  const repair = vi.fn();
  const previews = createLivePreviews(() => time);
  let view: LivePreviewView = {
    content: "v1",
    chatId: "chat-1",
    files: { "app/page.tsx": "v1" },
    isCanvasOpen: true,
    isWorking: false,
    canAutoRun: true,
    repair,
    ...first,
  };
  const show = (change: Partial<LivePreviewView> = {}) => previews.update((view = { ...view, ...change }));
  show();
  return { previews, repair, show, wait: (seconds: number) => (time += seconds * 1000) };
}

describe("the automatic start of a creation", () => {
  it("starts each creation once, however often the page renders", async () => {
    const { previews, show } = openPage();
    show();
    await answers[0].end({ previewUrl: "https://a" });
    show();
    expect(answers).toHaveLength(1);
    expect(answers[0].body).toMatchObject({ auto: true, chatId: "chat-1", files: { "app/page.tsx": "v1" } });
    expect(previews.get()).toEqual({ status: "ready", url: "https://a" });
    show({ content: "v2", files: { "app/page.tsx": "v2" } });
    expect(answers).toHaveLength(2);
  });

  it.each([{ canAutoRun: false }, { files: null }, { isCanvasOpen: false }])("starts nothing with %o", (view) => {
    openPage(view);
    expect(answers).toHaveLength(0);
  });

  it("starts nothing again when the Canvas is closed and opened", async () => {
    const { previews, show, repair } = openPage();
    show({ isCanvasOpen: false });
    show({ isCanvasOpen: true });
    await answers[0].end({ previewUrl: "https://a" });
    show({ isCanvasOpen: false });
    show({ isCanvasOpen: true });
    expect(answers).toHaveLength(1);
    expect(previews.get()).toEqual({ status: "ready", url: "https://a" });
    expect(repair).not.toHaveBeenCalled();
  });

  it("starts nothing again after the last repair failed", async () => {
    const { previews, show } = openPage({ repair: undefined });
    await answers[0].end(BROKEN);
    show({ isCanvasOpen: false });
    show({ isCanvasOpen: true });
    expect(answers).toHaveLength(1);
    expect(previews.get()).toMatchObject({ status: "error", codeError: BROKEN.codeError });
  });

  it("opens the Canvas on the files once the preview has ended, or on another creation", async () => {
    const { previews, show, wait } = openPage();
    wait(60);
    await answers[0].end({ previewUrl: "https://a" });
    show({ isCanvasOpen: false });
    wait(PREVIEW_LIFETIME_SECONDS - 60);
    show({ isCanvasOpen: true });
    expect(previews.get()).toEqual({ status: "idle" });
    void previews.start();
    await answers[1].end({ previewUrl: "https://b" });
    show({ isCanvasOpen: false, canAutoRun: false });
    show({ isCanvasOpen: true, content: "older" });
    expect(previews.get()).toEqual({ status: "idle" });
  });
});

describe("the repair no one asked for", () => {
  it("is sent for an error of the code, once", async () => {
    const { previews, repair } = openPage();
    await answers[0].end(BROKEN);
    expect(repair.mock.calls).toEqual([[BROKEN.codeError]]);
    expect(previews.get()).toMatchObject({ status: "error", content: "v1" });
  });

  it("is not sent when the machine or the network failed: the files stay on screen", async () => {
    for (const answer of [{ error: "Preview unavailable right now." }, new Error("offline")]) {
      const { previews, repair } = openPage();
      await answers.at(-1)!.end(answer);
      expect(repair).not.toHaveBeenCalled();
      expect(previews.get()).toEqual({ status: "idle" });
    }
  });

  it("is not sent once a message was sent, whether it closed the Canvas or not", async () => {
    for (const isCanvasOpen of [true, false]) {
      const { previews, show, repair } = openPage();
      show({ isWorking: true, isCanvasOpen, canAutoRun: false });
      show({ isWorking: false });
      await answers.at(-1)!.end(BROKEN);
      expect(repair).not.toHaveBeenCalled();
      expect(previews.get()).toEqual({ status: "idle" });
    }
  });

  it("is not sent while an image is made, nor after it", async () => {
    const { show, repair } = openPage();
    show({ isWorking: true, canAutoRun: false });
    await answers[0].end(BROKEN);
    show({ isWorking: false, canAutoRun: true });
    expect(repair).not.toHaveBeenCalled();
    expect(answers).toHaveLength(1);
  });

  it("is not sent when the message left before the next render, or the page was closed", async () => {
    const { previews, repair } = openPage();
    previews.stop();
    await answers[0].end(BROKEN);
    expect(repair).not.toHaveBeenCalled();
  });

  it("is not sent when the Canvas was closed: the error waits there with the button", async () => {
    const { previews, show, repair } = openPage();
    show({ isCanvasOpen: false });
    await answers[0].end(BROKEN);
    show({ isCanvasOpen: true });
    expect(repair).not.toHaveBeenCalled();
    expect(answers).toHaveLength(1);
    expect(previews.get()).toMatchObject({ status: "error", codeError: BROKEN.codeError });
  });

  it("is not sent for a start asked with the button", async () => {
    const { previews, repair } = openPage({ canAutoRun: false });
    void previews.start();
    void previews.start();
    expect(answers).toHaveLength(1);
    expect(answers[0].body).not.toHaveProperty("auto");
    await answers[0].end(BROKEN);
    expect(repair).not.toHaveBeenCalled();
    expect(previews.get()).toMatchObject({ status: "error" });
  });

  it("belongs to the new creation, not to the one it replaced", async () => {
    const { show, repair } = openPage();
    show({ content: "v2", files: { "app/page.tsx": "v2" } });
    await answers[0].end(BROKEN);
    expect(repair).not.toHaveBeenCalled();
    await answers[1].end(BROKEN);
    expect(repair).toHaveBeenCalledTimes(1);
  });
});

describe("a start asked with the button", () => {
  it("shows its result when an answer begins or ends meanwhile", async () => {
    for (const isWorking of [true, false]) {
      const { previews, show } = openPage({ canAutoRun: false, isWorking });
      void previews.start();
      show({ isWorking: !isWorking });
      show({ isWorking });
      expect(previews.get()).toEqual({ status: "booting" });
      await answers.at(-1)!.end({ previewUrl: "https://a" });
      expect(previews.get()).toEqual({ status: "ready", url: "https://a" });
    }
  });

  it("goes on when a new version comes, until that one starts", async () => {
    const { previews, show } = openPage({ canAutoRun: false });
    void previews.start();
    show({ content: "v2" });
    expect(previews.get()).toEqual({ status: "booting" });
    show({ canAutoRun: true });
    await answers[0].end({ previewUrl: "https://v1" });
    await answers[1].end({ previewUrl: "https://v2" });
    expect(previews.get()).toEqual({ status: "ready", url: "https://v2" });
  });

  it("is forgotten when the Canvas opens on another creation", async () => {
    const { previews, show } = openPage({ canAutoRun: false });
    void previews.start();
    show({ isCanvasOpen: false });
    show({ isCanvasOpen: true, content: "older" });
    await answers[0].end({ previewUrl: "https://a" });
    expect(previews.get()).toEqual({ status: "idle" });
  });
});

describe("a start while an outdated one still runs", () => {
  it("waits for its end, then starts the new version once", async () => {
    const { previews, show, wait } = openPage();
    show({ content: "v2", files: { "app/page.tsx": "v2" } });
    show({ content: "v3", files: { "app/page.tsx": "v3" } });
    expect(answers).toHaveLength(1);
    expect(previews.get()).toEqual({ status: "booting" });
    wait(80);
    await answers[0].end(BROKEN);
    expect(answers).toHaveLength(2);
    expect(answers[1].body).toMatchObject({ auto: true, files: { "app/page.tsx": "v3" } });
    await answers[1].end({ previewUrl: "https://v3" });
    wait(PREVIEW_LIFETIME_SECONDS - 1);
    show({ isCanvasOpen: false });
    show({ isCanvasOpen: true });
    expect(previews.get()).toEqual({ status: "ready", url: "https://v3" });
  });

  it("waits with the button too, even when the old one loses the network", async () => {
    const { previews, show } = openPage();
    previews.stop();
    show({ isWorking: true });
    show({ isWorking: false });
    void previews.start();
    expect(answers).toHaveLength(1);
    await answers[0].end(new Error("network"));
    expect(answers).toHaveLength(2);
    expect(answers[1].body).not.toHaveProperty("auto");
    await answers[1].end({ previewUrl: "https://a" });
    expect(previews.get()).toEqual({ status: "ready", url: "https://a" });
  });

  it("uses no preview when it is outdated before its turn", async () => {
    const { previews, show } = openPage();
    show({ content: "v2" });
    previews.stop();
    await answers[0].end({ previewUrl: "https://a" });
    expect(answers).toHaveLength(1);
    expect(previews.get()).toEqual({ status: "idle" });
  });
});

describe("the error in the Canvas", () => {
  const files = { "app/page.tsx": "export default function Page() { return null }", "package.json": "{}" };
  const project = (title: string) =>
    `<quill-artifact>${JSON.stringify({ artifactVersion: 1, artifact: { type: "nextjs-bundle", title, payload: { files } } })}</quill-artifact>`;
  const canvas = (previews: ReturnType<typeof createLivePreviews>, content: string, isWorking: boolean) =>
    renderToStaticMarkup(
      <CanvasPanel content={content} onClose={() => {}} isWorking={isWorking} livePreview={previews.get()} onFixError={isWorking ? undefined : vi.fn()} />,
    );

  it("comes back with the button when a repair was refused, cut or changed nothing", async () => {
    const { previews, show } = openPage({ content: project("Shop"), files });
    await answers[0].end(BROKEN);
    show({ isWorking: true, canAutoRun: false });
    expect(canvas(previews, project("Shop"), true)).not.toContain("Module not found: uuid");
    show({ isWorking: false, canAutoRun: true });
    const html = canvas(previews, project("Shop"), false);
    expect(html).toContain("Module not found: uuid");
    expect(html).toContain("Fix with Nirlo");
    expect(answers).toHaveLength(1);
  });

  it("is gone once a new version came", async () => {
    const { previews, show } = openPage({ content: project("Shop"), files });
    await answers[0].end(BROKEN);
    show({ content: project("Shop 2"), canAutoRun: false });
    expect(canvas(previews, project("Shop 2"), false)).not.toContain("Module not found: uuid");
  });
});

describe("the machine of a preview that is closed", () => {
  const READY = { sbxId: "a", previewUrl: "https://a" };
  const A = { sbxId: "a", chatId: "chat-1" };
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
  afterEach(() => void vi.useRealTimers());
  const end = async (index: number, answer: Answer) => {
    const done = answers[index].end(answer);
    await vi.advanceTimersByTimeAsync(0);
    await done;
  };
  const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

  it("stops once when the page is closed, reloaded or left", async () => {
    const { previews } = openPage();
    await end(0, READY);
    expect(stopped).toEqual([]);
    previews.close();
    previews.close();
    expect(stopped).toEqual([A]);
    // The browser may show the same page again.
    expect(previews.get()).toEqual({ status: "idle" });
  });

  it("stops two minutes after the Canvas is closed, and starts nothing by itself afterwards", async () => {
    const { previews, show } = openPage();
    await end(0, READY);
    show({ isCanvasOpen: false });
    await pass(CLOSED_CANVAS_SECONDS - 1);
    expect(stopped).toEqual([]);
    await pass(1);
    expect(stopped).toEqual([A]);
    show({ isCanvasOpen: true });
    expect(previews.get()).toEqual({ status: "idle" });
    expect(answers).toHaveLength(1);
  });

  it("goes on when the Canvas opens again in time", async () => {
    const { previews, show } = openPage();
    await end(0, READY);
    for (let i = 0; i < 3; i++) {
      show({ isCanvasOpen: false });
      await pass(CLOSED_CANVAS_SECONDS - 1);
      show({ isCanvasOpen: true });
    }
    await pass(CLOSED_CANVAS_SECONDS * 2);
    expect(stopped).toEqual([]);
    expect(previews.get()).toEqual({ status: "ready", url: "https://a" });
  });

  it("counts the time from the answer when the Canvas was closed during the start", async () => {
    const { show } = openPage();
    show({ isCanvasOpen: false });
    await pass(CLOSED_CANVAS_SECONDS * 2);
    await end(0, READY);
    await pass(CLOSED_CANVAS_SECONDS - 1);
    expect(stopped).toEqual([]);
    await pass(1);
    expect(stopped).toEqual([A]);
  });

  it("stops the one that a new start replaces, and one that came too late", async () => {
    const { previews, show } = openPage();
    await end(0, READY);
    show({ content: "v2" });
    expect(stopped).toEqual([A]);
    show({ content: "v3" });
    await end(1, { sbxId: "b", previewUrl: "https://b" });
    expect(stopped).toEqual([A, { sbxId: "b", chatId: "chat-1" }]);
    await end(2, { sbxId: "c", previewUrl: "https://c" });
    expect(stopped).toHaveLength(2);
    expect(previews.get()).toEqual({ status: "ready", url: "https://c" });
  });

  it("stops when an older version is opened, and starts and repairs nothing by itself on the way back", async () => {
    const { previews, show, repair } = openPage();
    await end(0, READY);
    previews.open("older");
    show({ content: "older", canAutoRun: false });
    expect(previews.get()).toEqual({ status: "idle" });
    expect(stopped).toEqual([A]);
    previews.open("v1");
    show({ content: "v1", canAutoRun: true });
    await pass(CLOSED_CANVAS_SECONDS * 2);
    expect(answers).toHaveLength(1);
    expect(stopped).toHaveLength(1);
    expect(repair).not.toHaveBeenCalled();
  });

  it.each([true, false])("stops one that was starting when an older version is opened (automatic: %s)", async (isAuto) => {
    const { previews, show, repair } = openPage({ canAutoRun: isAuto });
    if (!isAuto) void previews.start();
    previews.open("older");
    show({ content: "older", canAutoRun: false });
    await end(0, READY);
    expect(previews.get()).toEqual({ status: "idle" });
    expect(stopped).toEqual([A]);
    expect(repair).not.toHaveBeenCalled();
  });

  it("goes on when what it shows is opened again from the chat", async () => {
    const { previews } = openPage({ content: "same" });
    await end(0, READY);
    previews.open("same");
    expect(previews.get()).toEqual({ status: "ready", url: "https://a" });
    expect(stopped).toEqual([]);
  });

  it("asks nothing for a machine that has ended, or that has no chat", async () => {
    const first = openPage();
    await end(0, READY);
    first.wait(PREVIEW_LIFETIME_SECONDS);
    first.previews.close();
    const second = openPage({ chatId: undefined });
    await end(1, READY);
    second.previews.close();
    expect(stopped).toEqual([]);
  });
});
