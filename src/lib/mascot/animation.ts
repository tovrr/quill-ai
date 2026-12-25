import { BEE_FRAME_MS, VISIT_FRAMES, VISIT_FRAME_MS, type BeeMood, type BeeVisit } from "@/lib/mascot/bee-art";

/** The bee settles after this long in one mood, so an open tab does not keep the device busy. */
export const REST_AFTER_MS = 20_000;

/** Calls `onFrame` for each new picture, until the returned function is called. */
export function startBeeFrames(onFrame: () => void): () => void {
  const startedAt = Date.now();
  const timer = setInterval(() => {
    if (document.hidden) return;
    if (Date.now() - startedAt > REST_AFTER_MS) clearInterval(timer);
    else onFrame();
  }, BEE_FRAME_MS);
  return () => clearInterval(timer);
}

/** In a conversation the bee shows itself after an answer, this long after the last time at the earliest. */
export const VISIT_EVERY_MS = 120_000;
/** An answer that took this long is worth a visit of the whole team, a little sooner than the others. */
export const LONG_ANSWER_MS = 20_000;
const TEAM_EVERY_MS = 30_000;
/** With nothing happening for this long, it comes to take one nap. */
export const NAP_AFTER_MS = 180_000;

/** The scene to play when an answer has arrived, or null: most answers bring none. */
export function visitAfterAnswer(input: { sinceLastMs: number; answerMs: number; visits: number }): BeeVisit | null {
  if (input.answerMs >= LONG_ANSWER_MS && input.sinceLastMs >= TEAM_EVERY_MS) return "team";
  if (input.sinceLastMs < VISIT_EVERY_MS) return null;
  return input.visits % 2 === 0 ? "hello" : "delivery";
}

/** An answer is seen first, then the bee comes. */
export const VISIT_DELAY_MS = 700;

/**
 * Decides when a scene is played in a conversation. Tell it the mood, and whether the place is `free`
 * (nothing to read there, nobody typing): `onVisit` gets the scene to show, or null when it ends.
 */
export function startVisits(onVisit: (visit: BeeVisit | null) => void) {
  let lastAt = Date.now();
  let visits = 0;
  let mood: BeeMood = "idle";
  let quiet = false;
  // The time spent on the answer, without the time an approval waited for the person.
  let answerMs = 0;
  let workingFrom: number | null = null;
  let arrival: ReturnType<typeof setTimeout> | undefined;
  let nap: ReturnType<typeof setTimeout> | undefined;
  let end: ReturnType<typeof setTimeout> | undefined;

  const play = (visit: BeeVisit) => {
    clearTimeout(end);
    onVisit(visit);
    end = setTimeout(() => onVisit(null), VISIT_FRAMES[visit] * VISIT_FRAME_MS);
  };
  const afterAnswer = () => {
    const now = Date.now();
    const visit = visitAfterAnswer({ sinceLastMs: now - lastAt, answerMs, visits });
    if (!visit || document.hidden) return;
    lastAt = now;
    if (visit !== "team") visits++;
    play(visit);
  };
  const stop = () => {
    clearTimeout(arrival);
    clearTimeout(nap);
    clearTimeout(end);
  };

  return {
    update(nextMood: BeeMood, free: boolean) {
      const settled = nextMood === "done" || nextMood === "idle";
      if (!settled && (mood === "done" || mood === "idle")) answerMs = 0;
      const working = nextMood === "working" || nextMood === "approved";
      if (working) workingFrom ??= Date.now();
      else if (workingFrom !== null) {
        answerMs += Date.now() - workingFrom;
        workingFrom = null;
      }

      const wasQuiet = quiet;
      const moodChanged = nextMood !== mood;
      quiet = free && settled;
      mood = nextMood;

      if (!quiet) {
        stop();
        if (wasQuiet) onVisit(null);
        return;
      }
      if (!wasQuiet) {
        nap = setTimeout(() => {
          if (!document.hidden) play("nap");
        }, NAP_AFTER_MS);
      }
      if (moodChanged || !wasQuiet) {
        clearTimeout(arrival);
        if (mood === "done") arrival = setTimeout(afterAnswer, VISIT_DELAY_MS);
      }
    },
    stop,
  };
}

/** Tells whether the end of a scrolled list is in view, at each scroll and each time the list or its frame changes size. */
export function watchEnd(list: HTMLElement, content: Element, onChange: (atEnd: boolean) => void): () => void {
  const check = () => onChange(list.scrollHeight - list.scrollTop - list.clientHeight < 8);
  const observer = new ResizeObserver(check);
  observer.observe(list);
  observer.observe(content);
  list.addEventListener("scroll", check, { passive: true });
  return () => {
    observer.disconnect();
    list.removeEventListener("scroll", check);
  };
}

const SNOW_FRAME_MS = 60;
/** It snows for a minute, then the last flakes land and nothing runs any more. */
export const SNOW_MS = 60_000;
const FLAKE_COLOR = "#a9c4e4";

interface Flake {
  x: number;
  y: number;
  size: number;
  speed: number;
}

/** Snow on this canvas, until it is over or the returned function is called. */
export function startSnow(canvas: HTMLCanvasElement): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};

  const newFlake = (y: number): Flake => ({
    x: Math.random() * canvas.width,
    y,
    size: Math.random() < 0.3 ? 4 : 3,
    speed: 1 + Math.random() * 1.5,
  });
  let flakes: Flake[] = [];
  // Setting the size also clears the canvas.
  const resize = () => {
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  flakes = Array.from({ length: Math.min(60, Math.round(canvas.width / 16)) }, () =>
    newFlake(-Math.random() * canvas.height),
  );

  const startedAt = Date.now();
  const timer = setInterval(() => {
    if (document.hidden) return;
    const snowing = Date.now() - startedAt < SNOW_MS;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = FLAKE_COLOR;
    flakes = flakes.flatMap((flake) => {
      const y = flake.y + flake.speed;
      if (y > canvas.height) return snowing ? [newFlake(-flake.size)] : [];
      const x = flake.x + Math.sin(y / 40) * 0.4;
      context.fillRect(Math.round(x), Math.round(y), flake.size, flake.size);
      return [{ ...flake, x, y }];
    });
    if (flakes.length === 0) clearInterval(timer);
  }, SNOW_FRAME_MS);
  return () => {
    clearInterval(timer);
    observer.disconnect();
  };
}
