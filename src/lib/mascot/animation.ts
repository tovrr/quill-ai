import { BEE_FRAME_MS, type BeeVisit } from "@/lib/mascot/bee-art";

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
