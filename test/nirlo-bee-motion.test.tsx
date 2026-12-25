import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NirloBee } from "@/components/agent/NirloBee";
import { PixelSnow } from "@/components/agent/PixelSnow";
import { REST_AFTER_MS, SNOW_MS, startBeeFrames, startSnow } from "@/lib/mascot/animation";
import { BEE_FRAME_MS, beeLayers } from "@/lib/mascot/bee-art";

// A static render reads the server value of a store: read the browser's instead.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_: unknown, inBrowser: () => unknown) => inBrowser(),
}));

const page = { hidden: false };
let reducedMotion = false;

beforeEach(() => {
  page.hidden = false;
  reducedMotion = false;
  vi.useFakeTimers({ now: new Date(2026, 11, 25, 12) });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { matchMedia: () => ({ matches: reducedMotion }) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the bee on screen", () => {
  const bee = (enabled: boolean) => renderToStaticMarkup(<NirloBee mood="idle" draft="" enabled={enabled} />);

  it("is there, unless the setting is off", () => {
    expect(bee(true)).toContain('data-testid="nirlo-bee"');
    expect(bee(false)).toBe("");
  });
});

describe("the snow on screen", () => {
  const snow = () => renderToStaticMarkup(<PixelSnow />);

  it("falls at the end of the year, unless less motion is asked for", () => {
    expect(snow()).toContain("<canvas");
    reducedMotion = true;
    expect(snow()).toBe("");
  });

  it("does not fall in spring", () => {
    vi.setSystemTime(new Date(2027, 3, 1, 12));
    expect(snow()).toBe("");
  });
});

describe("startBeeFrames", () => {
  it.each(["idle", "approval"] as const)("rests after a while in the mood %s", (mood) => {
    const onFrame = vi.fn();
    startBeeFrames(mood, onFrame);
    vi.advanceTimersByTime(REST_AFTER_MS + BEE_FRAME_MS);
    expect(onFrame).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["working", "approved"] as const)("goes on in the mood %s, until it is stopped", (mood) => {
    const stop = startBeeFrames(mood, () => {});
    vi.advanceTimersByTime(REST_AFTER_MS * 3);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("draws nothing in a hidden tab", () => {
    page.hidden = true;
    const onFrame = vi.fn();
    startBeeFrames("working", onFrame);
    vi.advanceTimersByTime(BEE_FRAME_MS * 10);
    expect(onFrame).not.toHaveBeenCalled();
  });

  it("can rest on any picture of a waiting approval: the red door is in all of them", () => {
    for (let frame = 0; frame < 120; frame++) {
      expect(beeLayers("approval", frame, "none").some((layer) => layer.color === "#ef4444")).toBe(true);
    }
  });
});

describe("startSnow", () => {
  const fillRect = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    clientWidth: 800,
    clientHeight: 400,
    getContext: () => ({ clearRect: () => {}, fillRect }),
  } as unknown as HTMLCanvasElement;
  const disconnect = vi.fn();

  beforeEach(() => {
    fillRect.mockClear();
    disconnect.mockClear();
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect = disconnect;
    });
  });

  it("snows for a minute, lets the last flakes land, then stops", () => {
    startSnow(canvas);
    vi.advanceTimersByTime(SNOW_MS - 1_000);
    expect(fillRect).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    // The slowest flake needs 400 pictures of 60 ms to cross the canvas.
    vi.advanceTimersByTime(1_000 + 410 * 60);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops at once when the chat is no longer empty", () => {
    startSnow(canvas)();
    expect(vi.getTimerCount()).toBe(0);
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
