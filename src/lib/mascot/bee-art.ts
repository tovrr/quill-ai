/**
 * The Nirlo bee, drawn pixel by pixel: the hive is Nirlo, the small bees are the agents, the big one
 * guards the door. Pure drawing, no React: `beeLayers` gives one SVG path per colour, so the picture
 * stays sharp at any size and needs no image file.
 */

export type BeeMood = "idle" | "typing" | "working" | "approved" | "approval" | "done" | "pet";
/** A short scene in a conversation: a wave, a delivery, a nap, or the whole team after a long task. */
export type BeeVisit = "hello" | "delivery" | "nap" | "team";
export type BeeSeason = "none" | "winter" | "new-year";

export const BEE_WIDTH = 40;
export const BEE_HEIGHT = 27;
export const BEE_FRAME_MS = 125;

export const VISIT_WIDTH = 100;
export const VISIT_FRAME_MS = 80;
/** How many pictures each scene has. It starts and ends out of sight, behind the message box. */
export const VISIT_FRAMES: Record<BeeVisit, number> = { hello: 50, delivery: 60, nap: 110, team: 64 };

/** The frame shown when the person asked their device for less motion. */
export const BEE_STILL_FRAME = 4;

const COLORS: Record<string, string> = {
  o: "#4a3f35", Y: "#fbbf24", k: "#1d1a18", p: "#f2a7a0", R: "#ef4444", G: "#22b07d",
  t: "#ffffff", a: "#bcd7f5", h: "#e0a63c", H: "#b97a24", D: "#2a1f16",
  b: "#6d9bf5", B: "#3f6fd1", v: "#a78bfa", V: "#7a5bd6", m: "#3cc79a", M: "#22926e",
};

type Sprite = readonly string[];

const BEE: Sprite = [
  "..........R..R.",
  "..........o..o.",
  "...ooooooooooo..",
  "..oYooYYooYYYYo.",
  ".oYYooYYooYYYYYo",
  "ooYYooYYooYYkYYo",
  "ooYYooYYooYYkYYo",
  ".oYYooYYooYYYYpo",
  "..oYooYYooYYYYo.",
  "...ooooooooooo..",
];
const BEE_BLINK: Sprite = BEE.map((row, i) => (i === 5 ? "ooYYooYYooYYYYYo" : row));
const BEE_ASLEEP: Sprite = BEE.map((row, i) => (i === 5 ? "ooYYooYYooYYYYYo" : i === 6 ? "ooYYooYYooYkkYYo" : row));
const HAT: Sprite = ["...RRR..", "..RRRRR.", ".RRRR.tt", ".RRRRRtt", "ttttttt."];
const WINGS: readonly Sprite[] = [
  [".aa..aa.", "attaatta", "atttttta", ".attata.", "..ataa.."],
  ["........", "aaa..aaa", "attttta.", ".attata.", "..ataa.."],
];
const WORKER: readonly Sprite[] = [
  [".aa.....", "..ta....", ".fFfFff.", "ffFfFfkf", ".fFfFff."],
  ["........", "aat.....", ".fFfFff.", "ffFfFfkf", ".fFfFff."],
];
const HIVE: Sprite = [
  "......hhhh......",
  "....hhhhhhhh....",
  "...HHHHHHHHHH...",
  "..hhhhhhhhhhhh..",
  ".hhhhhhhhhhhhhh.",
  ".HHHHHHHHHHHHHH.",
  "hhhhhhhhhhhhhhhh",
  "hhhhhhhhhhhhhhhh",
  "HHHHHHDDDDHHHHHH",
  "hhhhhDDDDDDhhhhh",
  "hhhhhDDDDDDhhhhh",
  "HHHHHDDDDDDHHHHH",
  "hhhhhDDDDDDhhhhh",
  ".hhhhDDDDDDhhhh.",
];
const HIVE_SNOW: Sprite = ["......tttt......", "....tttttttt....", "...tttttattttt..", "..tt.ttt..tt.t..", "..a...t....a...."];
const ATTENTION: Sprite = [".YYYYY.", "YYYkYYY", "YYYkYYY", "YYYkYYY", "YYYYYYY", "YYYkYYY", ".YYYYY.", "..YY..."];
const HONEY: Sprite = ["..ooo..", ".hhhhh.", "hYYYYYh", "hhYhYhh", "hhhhhhh", ".hhhhh."];
const GIFT: Sprite = [".RR.RR.", "...R...", "bbbRbbb", "bbbRbbb", "RRRRRRR", "bbbRbbb"];
const SLEEP: Sprite = ["bbbb", "..b.", ".b..", "bbbb"];
const CHECK: Sprite = ["......G", ".....GG", "GG..GG.", ".GGGG..", "..GG..."];
const HEART: Sprite = [".RR.RR.", "RRRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."];

const WORKER_COLORS = [
  { f: "b", F: "B" },
  { f: "v", F: "V" },
  { f: "m", F: "M" },
] as const;

const HIVE_X = 24;
const DOOR_X = HIVE_X + 5;
/** Where the big bee is when it stands on the edge of the message box. */
const GROUND = BEE_HEIGHT - BEE.length;
const HOP = [0, 1, 2, 1];
const HOVER = [0, 0, 1, 1, 2, 2, 1, 1];

function mirrored(sprite: Sprite): Sprite {
  const width = Math.max(...sprite.map((row) => row.length));
  return sprite.map((row) => [...row.padEnd(width, ".")].reverse().join(""));
}

/** Snow and the hat from 1 December to 6 January, fireworks on 31 December and 1 January. */
export function beeSeason(date: Date): BeeSeason {
  const month = date.getMonth();
  const day = date.getDate();
  if ((month === 11 && day === 31) || (month === 0 && day === 1)) return "new-year";
  return month === 11 || (month === 0 && day <= 6) ? "winter" : "none";
}

/** What the bee does. A request that waits for the person wins over everything else. */
export function beeMood(input: {
  waitsForApproval: boolean;
  approved: boolean;
  working: boolean;
  ended: boolean;
}): Exclude<BeeMood, "typing" | "pet"> {
  if (input.waitsForApproval) return "approval";
  if (input.working) return input.approved ? "approved" : "working";
  return input.ended ? "done" : "idle";
}

/** The door the bee is seen with: it turns green only on a yes, and a refused or abandoned request keeps the red one. */
export function beeDoor(last: "approval" | "approved", mood: BeeMood): "approval" | "approved" {
  return mood === "approval" || mood === "approved" ? mood : last;
}

/** An empty picture of this width, and what can be drawn in it. */
function newScene(width: number, frame: number, season: BeeSeason) {
  const pixels = new Map<number, string>();
  const dot = (x: number, y: number, color: string) => {
    const column = Math.round(x);
    const row = Math.round(y);
    if (column < 0 || column >= width || row < 0 || row >= BEE_HEIGHT) return;
    pixels.set(row * width + column, COLORS[color]!);
  };
  const put = (sprite: Sprite, x: number, y: number, recolor: Record<string, string> = {}) => {
    sprite.forEach((row, dy) => [...row].forEach((c, dx) => c !== "." && dot(x + dx, y + dy, recolor[c] ?? c)));
  };
  const facing = (sprite: Sprite, left: boolean) => (left ? mirrored(sprite) : sprite);

  const festive = season !== "none";
  const hop = (shift = 0) => HOP[(frame + shift) % HOP.length]!;

  const worker = (i: 0 | 1 | 2, x: number, y: number, left = false) =>
    put(facing(WORKER[(frame + i) % 2]!, left), x, y, WORKER_COLORS[i]);
  const guard = (x: number, y: number, left = false, flapping = true, asleep = false) => {
    put(facing(WINGS[flapping ? frame % 2 : 0]!, left), x + (left ? 7 : 1), y - 2);
    put(facing(asleep ? BEE_ASLEEP : frame % 28 < 2 ? BEE_BLINK : BEE, left), x, y);
    if (festive) put(facing(HAT, left), x + (left ? 0 : 8), y - 2);
  };
  const hive = (door?: "R" | "G") => {
    const top = BEE_HEIGHT - HIVE.length;
    put(HIVE, HIVE_X, top);
    if (festive) put(HIVE_SNOW, HIVE_X, top - 1);
    if (!door) return;
    for (let y = BEE_HEIGHT - 5; y < BEE_HEIGHT; y += 2) for (let x = 0; x < 6; x++) dot(DOOR_X + x, y, door);
  };

  return { pixels, dot, put, worker, guard, hive, hop, festive };
}

function drawMood(mood: BeeMood, frame: number, season: BeeSeason): Map<number, string> {
  const { pixels, dot, put, worker, guard, hive, hop, festive } = newScene(BEE_WIDTH, frame, season);
  const hover = HOVER[(frame >> 1) % HOVER.length]!;

  if (festive) {
    for (let i = 0; i < 6; i++) {
      dot((i * 23 + (frame >> 3) + (i % 3)) % BEE_WIDTH, (i * 11 + (frame >> 1)) % (BEE_HEIGHT + 4), "a");
    }
  }
  if (season === "new-year" && mood === "idle") {
    [0, 1].forEach((i) => {
      const age = (frame + i * 14) % 28;
      if (age > 8) return;
      for (let ray = 0; ray < 8; ray++) {
        const angle = (ray * Math.PI) / 4;
        dot(8 + i * 14 + Math.cos(angle) * age * 0.8, 8 + Math.sin(angle) * age * 0.8, i ? "R" : "Y");
      }
    });
  }

  switch (mood) {
    case "idle":
    case "working":
    case "done":
      hive();
      guard(7, GROUND, false, frame % 28 < 8);
      worker(0, 0, hover > 1 ? 12 : 11);
      worker(1, 13, hover > 1 ? 7 : 8);
      worker(2, 28, hover ? 6 : 5, true);
      break;
    case "typing":
      hive();
      guard(7, GROUND, true, false);
      worker(0, 0, 10);
      worker(1, 13, 8, true);
      worker(2, 28, 6, true);
      break;
    case "approval":
    case "approved":
      hive(mood === "approval" ? "R" : "G");
      guard(8, GROUND, true, false);
      worker(0, 0, 22);
      worker(1, 20, 8, true);
      worker(2, 30, 6, true);
      if (mood === "approval") put(ATTENTION, 9, 5 + ((frame >> 2) % 2));
      break;
    case "pet":
      hive();
      guard(7, GROUND - hop());
      worker(0, 0, 11 - hop());
      worker(1, 13, 7 - hop(1));
      worker(2, 28, 6 - hop(2), true);
      put(HEART, 20, 6 - (frame % 6));
      break;
  }
  return pixels;
}

/** The row of a bee that comes up at `from`, stands on the edge of the box, and is gone again at `until`. */
function standing(frame: number, from: number, until: number, top: number): number {
  const up = Math.max(0, Math.min(1, (frame - from) / 7, (until - 1 - frame) / 7));
  return Math.round(BEE_HEIGHT + 2 - up * (BEE_HEIGHT + 2 - top));
}

function drawVisit(visit: BeeVisit, frame: number, season: BeeSeason): Map<number, string> {
  const { pixels, dot, put, worker, guard, hop, festive } = newScene(VISIT_WIDTH, frame, season);
  const end = VISIT_FRAMES[visit];

  switch (visit) {
    case "hello": {
      // First only the eyes over the edge, then all of it, waving.
      const waving = frame >= 18 && frame < 40;
      const y = frame < 18 ? standing(frame, 0, end, GROUND + 3) : standing(frame, -7, end, GROUND);
      guard(80, y, true, waving);
      if (waving) {
        const raised = (frame >> 1) % 2;
        [0, 1, 2].forEach((i) => dot(79 - i, y + 4 - i * (raised + 1), "Y"));
      }
      break;
    }
    case "delivery": {
      const way = frame / (end - 1);
      const x = Math.round(8 + way * 74);
      const y = Math.round(BEE_HEIGHT + 2 - Math.sin(way * Math.PI) * 21);
      put(festive ? GIFT : HONEY, x + 4, y + 10);
      guard(x, y);
      break;
    }
    case "nap": {
      const y = standing(frame, 0, end, GROUND);
      guard(80, y, true, false, true);
      if (frame < 14 || frame > end - 12) break;
      [0, 1].forEach((i) => {
        const age = (frame + i * 14) % 28;
        put(SLEEP, 76 - (age >> 2), 13 - (age >> 1));
      });
      break;
    }
    case "team": {
      ([0, 1, 2] as const).forEach((i) => {
        const y = standing(frame, 6 + i * 4, end - i * 3, BEE_HEIGHT - 5);
        worker(i, 66 - i * 11, y - hop(i));
      });
      const cheering = frame >= 20 && frame < end - 10;
      guard(80, standing(frame, 0, end, GROUND) - (cheering ? hop() : 0));
      if (cheering) put(CHECK, 84, 6);
      break;
    }
  }
  return pixels;
}

export type BeeLayers = { color: string; d: string }[];

export function beeLayers(mood: BeeMood, frame: number, season: BeeSeason): BeeLayers {
  return layersOf(drawMood(mood, frame, season), BEE_WIDTH);
}

export function visitLayers(visit: BeeVisit, frame: number, season: BeeSeason): BeeLayers {
  return layersOf(drawVisit(visit, frame, season), VISIT_WIDTH);
}

function layersOf(pixels: Map<number, string>, width: number): BeeLayers {
  const paths = new Map<string, string>();
  for (let y = 0; y < BEE_HEIGHT; y++) {
    for (let x = 0; x < width; ) {
      const color = pixels.get(y * width + x);
      let end = x + 1;
      while (end < width && pixels.get(y * width + end) === color) end++;
      if (color) paths.set(color, `${paths.get(color) ?? ""}M${x} ${y}h${end - x}v1h${x - end}z`);
      x = end;
    }
  }
  return [...paths].map(([color, d]) => ({ color, d }));
}
