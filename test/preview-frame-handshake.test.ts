import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  answerPreviewReady,
  PREVIEW_ERROR_MESSAGE,
  PREVIEW_FRAME_HTML,
  PREVIEW_HTML_MESSAGE,
  PREVIEW_READY_MESSAGE,
  PREVIEW_SHELL_HTML,
} from "@/lib/preview-isolation";

// The project has no DOM library: the frame's real script runs in a vm with the few browser
// objects it uses.
const APP = "https://nirlo.app";
const FRAME_URL = `${APP}/api/preview/frame`;
const PAGE = "<h1>Hi</h1><script>window.ran = true</script>";
const HTML_MESSAGE = { type: PREVIEW_HTML_MESSAGE, html: PAGE };

class FakeElement {
  closest(_selector: string): unknown {
    return null;
  }
}

class FakeSubmitEvent {
  submitter: unknown;
  constructor(
    public type: string,
    init: { submitter?: unknown },
  ) {
    this.submitter = init.submitter;
  }
}

type Listener = (event: unknown) => void;

function openFrame() {
  const parent = { postMessage: vi.fn() };
  const messageListeners = new Set<Listener>();
  const errorListeners: Record<string, Listener> = {};
  const clickListeners: Listener[] = [];
  const write = vi.fn();
  const window = {
    parent,
    addEventListener: (type: string, listener: Listener) => {
      if (type === "message") messageListeners.add(listener);
      else errorListeners[type] = listener;
    },
    removeEventListener: (_type: string, listener: Listener) => messageListeners.delete(listener),
  };
  const document = {
    open: vi.fn(),
    write,
    close: vi.fn(),
    body: { appendChild: vi.fn() },
    createElement: () => ({ style: {}, setAttribute: vi.fn(), remove: vi.fn() }),
    querySelector: () => null,
    addEventListener: (_type: string, listener: Listener) => clickListeners.push(listener),
  };
  const location = { origin: APP, href: FRAME_URL };
  const script = PREVIEW_FRAME_HTML.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
  vm.runInNewContext(script, {
    window,
    document,
    location,
    URL,
    Element: FakeElement,
    SubmitEvent: FakeSubmitEvent,
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
  });
  return {
    window,
    document,
    parent,
    write,
    errorListeners,
    location,
    receive: (message: { source?: unknown; origin?: string; data?: unknown }) =>
      [...messageListeners].forEach((listener) => listener({ source: parent, origin: APP, data: HTML_MESSAGE, ...message })),
    click: (event: unknown) => clickListeners.forEach((listener) => listener(event)),
  };
}

function submitButton(form: Record<string, unknown>, props: Record<string, unknown> = {}) {
  const button = Object.assign(new FakeElement(), { tagName: "BUTTON", type: "submit", formNoValidate: false, form, ...props });
  button.closest = (selector) => (selector.startsWith("button") ? button : null);
  return button;
}

function link(href: string, target: string | null = null) {
  const anchor = Object.assign(new FakeElement(), {
    getAttribute: (name: string) => (name === "href" ? href : name === "target" ? target : null),
  });
  anchor.closest = (selector) => (selector.startsWith("a[href]") ? anchor : null);
  return anchor;
}

describe("preview frame script", () => {
  it("tells the app that it is ready, and only the app", () => {
    expect(openFrame().parent.postMessage).toHaveBeenCalledExactlyOnceWith({ type: PREVIEW_READY_MESSAGE }, APP);
  });

  it("writes the page it receives, scripts included, and only the first one", () => {
    const frame = openFrame();
    frame.receive({});
    frame.receive({ data: { type: PREVIEW_HTML_MESSAGE, html: "second" } });
    expect(frame.write).toHaveBeenCalledExactlyOnceWith(PAGE);
  });

  it("tells the app the errors of the page, once it is there", () => {
    const frame = openFrame();
    expect(frame.errorListeners).toEqual({});
    frame.receive({});
    frame.errorListeners.error({ message: "Uncaught Error: a" });
    frame.errorListeners.error({ message: "Uncaught ", error: new Error("storage refused") });
    frame.errorListeners.unhandledrejection({ reason: new Error("b") });
    frame.errorListeners.unhandledrejection({ reason: "c".repeat(9_000) });
    expect(frame.parent.postMessage.mock.calls.slice(1)).toEqual(
      ["Uncaught Error: a", "storage refused", "b", "c".repeat(2_000)].map((error) => [{ type: PREVIEW_ERROR_MESSAGE, error }, APP]),
    );
  });

  it.each([
    ["another window", { source: { postMessage: () => {} } }],
    ["another origin", { origin: "https://evil.example" }],
    ["another message type", { data: { type: "other", html: PAGE } }],
    ["no HTML", { data: { type: PREVIEW_HTML_MESSAGE } }],
    ["no data", { data: null }],
  ])("ignores a message with %s", (_name, message) => {
    const frame = openFrame();
    frame.receive(message);
    expect(frame.write).not.toHaveBeenCalled();
  });

  it("gives the page a storage of its own before its scripts run", () => {
    const { window, receive, write } = openFrame();
    const storage = window as unknown as Record<"localStorage" | "sessionStorage", Storage>;
    write.mockImplementation(() => storage.localStorage.setItem("seen", 1 as never));
    receive({});
    const { localStorage, sessionStorage } = storage;
    expect([localStorage.getItem("seen"), localStorage.getItem("none"), localStorage.getItem("getItem")]).toEqual(["1", null, null]);
    localStorage.setItem("tasks", "[]");
    expect([localStorage.length, localStorage.key(1), localStorage.key(2), [...Object.keys(localStorage)]]).toEqual([2, "tasks", null, ["seen", "tasks"]]);
    localStorage.removeItem("seen");
    expect(localStorage.length).toBe(1);
    localStorage.clear();
    expect([localStorage.length, localStorage.getItem("tasks"), sessionStorage.length]).toEqual([0, null, 0]);
  });

  it("shows a message in the page, and answers yes to a question", () => {
    vi.useFakeTimers();
    try {
      const { window, document, receive } = openFrame();
      const dialogs = window as unknown as Record<"alert" | "confirm" | "prompt", (...args: unknown[]) => unknown>;
      receive({});
      dialogs.alert("<b>Merci</b>");
      expect(document.body.appendChild).toHaveBeenCalledWith(expect.objectContaining({ textContent: "<b>Merci</b>" }));
      expect(dialogs.confirm("Delete?")).toBe(true);
      expect([dialogs.prompt("Name?"), dialogs.prompt("Name?", "Ana")]).toEqual([null, "Ana"]);
      expect(document.body.appendChild).toHaveBeenCalledTimes(4);
      const box = document.body.appendChild.mock.calls[1][0] as { remove: () => void };
      expect(box.remove).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(box.remove).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("fires the page's submit handler on a click, without a real submit", () => {
    const frame = openFrame();
    frame.receive({});
    const form = { noValidate: false, reportValidity: () => true, dispatchEvent: vi.fn() };
    const button = submitButton(form);
    const preventDefault = vi.fn();
    frame.click({ defaultPrevented: false, target: button, preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(form.dispatchEvent.mock.calls[0][0]).toMatchObject({ type: "submit", submitter: button });
  });

  it("fires no submit for an invalid form, a plain button or a click the page already handled", () => {
    const frame = openFrame();
    frame.receive({});
    const dispatchEvent = vi.fn();
    const valid = { noValidate: false, reportValidity: () => true, dispatchEvent };
    const invalid = { ...valid, reportValidity: () => false };
    const preventDefault = vi.fn();
    frame.click({ defaultPrevented: false, target: submitButton(invalid), preventDefault });
    frame.click({ defaultPrevented: false, target: submitButton(valid, { type: "button" }), preventDefault });
    frame.click({ defaultPrevented: true, target: submitButton(valid), preventDefault });
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it.each([
    ["/#prices", null, "#prices"],
    ["index.html#prices", null, "#prices"],
    ["#prices", "_blank", "#prices"],
    ["/about", null, ""],
    ["", null, ""],
    ["https://example.com/#prices", null, ""],
    ["https://example.com", "_blank", ""],
    ["mailto:hi@example.com", null, ""],
    ["http://", null, ""],
  ])("keeps a click on the link %j (target %j) in the page", (href, target, hash) => {
    const frame = openFrame();
    frame.receive({});
    const preventDefault = vi.fn();
    frame.click({ defaultPrevented: false, target: link(href, target), preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(frame.location.href).toBe(hash || FRAME_URL);
  });

  it("leaves #links, javascript: links and clicks the page already handled to the browser", () => {
    const frame = openFrame();
    frame.receive({});
    const preventDefault = vi.fn();
    frame.click({ defaultPrevented: false, target: link("#prices"), preventDefault });
    frame.click({ defaultPrevented: false, target: link("javascript:void(0)"), preventDefault });
    frame.click({ defaultPrevented: true, target: link("/#prices"), preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(frame.location.href).toBe(FRAME_URL);
  });
});

describe("preview shell script", () => {
  function openShell() {
    const parent = { postMessage: vi.fn() };
    const frame = { postMessage: vi.fn() };
    let listener: Listener = () => {};
    const window = { parent, frames: [frame], addEventListener: (_type: string, added: Listener) => (listener = added) };
    const script = PREVIEW_SHELL_HTML.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
    vm.runInNewContext(script, { window, location: { origin: APP } });
    return { parent, frame, receive: (message: unknown) => listener(message) };
  }

  it("passes the frame's ready message to the app, and the app's page to the frame", () => {
    const { parent, frame, receive } = openShell();
    receive({ source: frame, origin: "null", data: { type: PREVIEW_READY_MESSAGE } });
    expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith({ type: PREVIEW_READY_MESSAGE }, APP);
    receive({ source: parent, origin: APP, data: HTML_MESSAGE });
    expect(frame.postMessage).toHaveBeenCalledExactlyOnceWith(HTML_MESSAGE, "*");
  });

  it("passes the text of an error to the app, from the frame only, and no other field", () => {
    const { parent, frame, receive } = openShell();
    const data = { type: PREVIEW_ERROR_MESSAGE, error: "x".repeat(9_000), html: PAGE };
    receive({ source: {}, origin: APP, data });
    receive({ source: frame, origin: "null", data: { ...data, error: {} } });
    expect(parent.postMessage).not.toHaveBeenCalled();
    receive({ source: frame, origin: "null", data });
    expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith({ type: PREVIEW_ERROR_MESSAGE, error: "x".repeat(2_000) }, APP);
  });

  it("passes nothing else", () => {
    const { parent, frame, receive } = openShell();
    receive({ source: frame, origin: "null", data: { type: "other" } });
    receive({ source: frame, origin: "null", data: HTML_MESSAGE });
    receive({ source: parent, origin: "https://other.example", data: HTML_MESSAGE });
    receive({ source: parent, origin: APP, data: { type: PREVIEW_HTML_MESSAGE } });
    receive({ source: {}, origin: APP, data: HTML_MESSAGE });
    receive({ source: parent, origin: APP, data: null });
    expect(parent.postMessage).not.toHaveBeenCalled();
    expect(frame.postMessage).not.toHaveBeenCalled();
  });
});

describe("app side of the handshake", () => {
  it("sends the page to its own frame once it is ready", () => {
    const frame = { postMessage: vi.fn() };
    answerPreviewReady({ source: frame as never, data: { type: PREVIEW_READY_MESSAGE } }, frame, PAGE);
    expect(frame.postMessage).toHaveBeenCalledExactlyOnceWith(HTML_MESSAGE, "*");
  });

  it("sends nothing for another window, another message or a missing frame", () => {
    const frame = { postMessage: vi.fn() };
    const other = { postMessage: vi.fn() };
    const ready = { type: PREVIEW_READY_MESSAGE };
    answerPreviewReady({ source: other as never, data: ready }, frame, PAGE);
    answerPreviewReady({ source: frame as never, data: { type: "other" } }, frame, PAGE);
    answerPreviewReady({ source: frame as never, data: null }, frame, PAGE);
    answerPreviewReady({ source: null, data: ready }, null, PAGE);
    expect(frame.postMessage).not.toHaveBeenCalled();
    expect(other.postMessage).not.toHaveBeenCalled();
  });
});
