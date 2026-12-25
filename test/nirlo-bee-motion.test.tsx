import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NirloBee } from "@/components/agent/NirloBee";
import { PixelSnow } from "@/components/agent/PixelSnow";
import {
  LONG_ANSWER_MS,
  NAP_AFTER_MS,
  REST_AFTER_MS,
  SNOW_MS,
  VISIT_DELAY_MS,
  VISIT_EVERY_MS,
  startBeeFrames,
  startSnow,
  startVisits,
  visitAfterAnswer,
  watchEnd,
} from "@/lib/mascot/animation";
import { BEE_FRAME_MS, VISIT_FRAMES, VISIT_FRAME_MS, beeDoor, beeLayers, visitLayers, type BeeVisit } from "@/lib/mascot/bee-art";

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
  const bee = (enabled: boolean) => renderToStaticMarkup(<NirloBee mood="idle" draft="" enabled={enabled} home clear />);

  it("is there, unless the setting is off", () => {
    expect(bee(true)).toContain('data-testid="nirlo-bee"');
    expect(bee(false)).toBe("");
  });
});

describe("the bee in a conversation", () => {
  const inChat = (mood: "idle" | "approval", clear = true) =>
    renderToStaticMarkup(<NirloBee mood={mood} draft="" enabled home={false} clear={clear} />);

  it("is out of sight, and comes out while an approval waits", () => {
    expect(inChat("idle")).toContain("invisible translate-y-full");
    expect(inChat("approval")).not.toContain("invisible");
  });

  it("leaves with the green door only when the request was approved", () => {
    expect(beeDoor("approval", "approved")).toBe("approved");
    expect(beeDoor("approved", "done")).toBe("approved");
    // Refused, or left for another question.
    expect(beeDoor("approval", "working")).toBe("approval");
    expect(beeDoor("approval", "idle")).toBe("approval");
    expect(beeDoor("approved", "approval")).toBe("approval");
  });

  it("does not come out over something to read", () => {
    expect(inChat("approval", false)).toContain("invisible translate-y-full");
  });
});

describe("visitAfterAnswer", () => {
  const quick = { sinceLastMs: VISIT_EVERY_MS, answerMs: 1_000, visits: 0 };

  it("is rare, and takes turns", () => {
    expect(visitAfterAnswer({ ...quick, sinceLastMs: VISIT_EVERY_MS - 1 })).toBeNull();
    expect(visitAfterAnswer(quick)).toBe("hello");
    expect(visitAfterAnswer({ ...quick, visits: 1 })).toBe("delivery");
  });

  it("brings the team after a long answer, but not twice in a row", () => {
    expect(visitAfterAnswer({ ...quick, answerMs: LONG_ANSWER_MS, sinceLastMs: 60_000 })).toBe("team");
    expect(visitAfterAnswer({ ...quick, answerMs: LONG_ANSWER_MS, sinceLastMs: 5_000 })).toBeNull();
  });
});

describe("startVisits", () => {
  let shown: BeeVisit | null;
  let visits: ReturnType<typeof startVisits>;
  /** An answer that took this long, and then its end. */
  const answer = (ms = 1_000) => {
    visits.update("working", true);
    vi.advanceTimersByTime(ms);
    visits.update("done", true);
    vi.advanceTimersByTime(VISIT_DELAY_MS);
  };
  const wait = (ms: number) => {
    visits.update("idle", true);
    vi.advanceTimersByTime(ms);
  };

  beforeEach(() => {
    shown = null;
    visits = startVisits((visit) => (shown = visit));
    vi.advanceTimersByTime(VISIT_EVERY_MS);
  });

  it("comes a moment after the answer, and leaves when the scene is over", () => {
    visits.update("working", true);
    visits.update("done", true);
    vi.advanceTimersByTime(VISIT_DELAY_MS - 1);
    expect(shown).toBeNull();
    vi.advanceTimersByTime(1);
    expect(shown).toBe("hello");
    visits.update("idle", true);
    vi.advanceTimersByTime(VISIT_FRAMES.hello * VISIT_FRAME_MS - 1);
    expect(shown).toBe("hello");
    vi.advanceTimersByTime(1);
    expect(shown).toBeNull();
  });

  it("says hello and brings something in turn, never too often", () => {
    answer();
    expect(shown).toBe("hello");
    wait(10_000);
    answer();
    expect(shown).toBeNull();
    wait(VISIT_EVERY_MS);
    answer();
    expect(shown).toBe("delivery");
  });

  it("naps once when nothing happens", () => {
    wait(NAP_AFTER_MS - 1);
    expect(shown).toBeNull();
    vi.advanceTimersByTime(1);
    expect(shown).toBe("nap");
    vi.advanceTimersByTime(NAP_AFTER_MS * 2);
    expect(shown).toBeNull();
  });

  it("stops at once when the place is no longer free, and starts the wait for a nap again", () => {
    wait(NAP_AFTER_MS);
    expect(shown).toBe("nap");
    visits.update("idle", false);
    expect(shown).toBeNull();
    vi.advanceTimersByTime(NAP_AFTER_MS * 2);
    expect(shown).toBeNull();
    wait(NAP_AFTER_MS - 1);
    expect(shown).toBeNull();
  });

  it("stays away when the person types before it comes", () => {
    visits.update("working", true);
    visits.update("done", true);
    visits.update("done", false);
    vi.advanceTimersByTime(VISIT_DELAY_MS);
    expect(shown).toBeNull();
  });

  it("plays nothing in a hidden tab, and keeps the visit for the next answer", () => {
    page.hidden = true;
    answer();
    wait(NAP_AFTER_MS);
    expect(shown).toBeNull();
    page.hidden = false;
    answer();
    expect(shown).toBe("hello");
  });

  it("counts the work before and after an approval, not the wait for it", () => {
    const withApproval = (workMs: number, waitMs: number) => {
      visits.update("working", true);
      vi.advanceTimersByTime(workMs);
      visits.update("approval", true);
      vi.advanceTimersByTime(waitMs);
      visits.update("approved", true);
      answer(LONG_ANSWER_MS / 2);
    };
    withApproval(LONG_ANSWER_MS / 2, 1_000);
    expect(shown).toBe("team");
    wait(VISIT_EVERY_MS);
    withApproval(1_000, LONG_ANSWER_MS * 2);
    expect(shown).toBe("hello");
  });

  it("leaves no timer behind", () => {
    answer();
    visits.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("watchEnd", () => {
  it("notices content that grows without a scroll, and stops when it is told to", () => {
    let resized = () => {};
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe = observe;
      disconnect = disconnect;
    });
    const list = Object.assign(new EventTarget(), { scrollHeight: 1_000, scrollTop: 600, clientHeight: 400 });
    const content = {} as Element;
    const onChange = vi.fn();
    const stop = watchEnd(list as unknown as HTMLElement, content, onChange);
    expect(observe).toHaveBeenCalledWith(content);

    resized();
    expect(onChange).toHaveBeenLastCalledWith(true);
    list.scrollHeight = 1_200;
    resized();
    expect(onChange).toHaveBeenLastCalledWith(false);
    list.scrollTop = 800;
    list.dispatchEvent(new Event("scroll"));
    expect(onChange).toHaveBeenLastCalledWith(true);

    stop();
    onChange.mockClear();
    list.dispatchEvent(new Event("scroll"));
    expect(onChange).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});

describe("visitLayers", () => {
  it.each(Object.keys(VISIT_FRAMES) as BeeVisit[])("%s starts and ends out of sight, inside the picture", (visit) => {
    for (const season of ["none", "winter"] as const) {
      expect(visitLayers(visit, 0, season)).toEqual([]);
      expect(visitLayers(visit, VISIT_FRAMES[visit] - 1, season)).toEqual([]);
      expect(visitLayers(visit, VISIT_FRAMES[visit] >> 1, season)).not.toEqual([]);
    }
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
  it("rests after a while", () => {
    const onFrame = vi.fn();
    startBeeFrames(onFrame);
    vi.advanceTimersByTime(REST_AFTER_MS + BEE_FRAME_MS);
    expect(onFrame).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops when it is told to", () => {
    startBeeFrames(() => {})();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("draws nothing in a hidden tab", () => {
    page.hidden = true;
    const onFrame = vi.fn();
    startBeeFrames(onFrame);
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
