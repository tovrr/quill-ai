/**
 * The Nirlo bee, drawn pixel by pixel: the hive is Nirlo, the small bees are the agents, the big one
 * guards the door. Pure drawing, no React: `beeLayers` gives one SVG path per colour, so the picture
 * stays sharp at any size and needs no image file.
 */

export type BeeMood = "idle" | "typing" | "working" | "approved" | "approval" | "done" | "pet";
export type BeeSeason = "none" | "winter" | "new-year";

export const BEE_WIDTH = 40;
export const BEE_HEIGHT = 27;
export const BEE_FRAME_MS = 125;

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

function drawScene(mood: BeeMood, frame: number, season: BeeSeason): Map<number, string> {
  const pixels = new Map<number, string>();
  const dot = (x: number, y: number, color: string) => {
    const column = Math.round(x);
    const row = Math.round(y);
    if (column < 0 || column >= BEE_WIDTH || row < 0 || row >= BEE_HEIGHT) return;
    pixels.set(row * BEE_WIDTH + column, COLORS[color]!);
  };
  const put = (sprite: Sprite, x: number, y: number, recolor: Record<string, string> = {}) => {
    sprite.forEach((row, dy) => [...row].forEach((c, dx) => c !== "." && dot(x + dx, y + dy, recolor[c] ?? c)));
  };
  const facing = (sprite: Sprite, left: boolean) => (left ? mirrored(sprite) : sprite);

  const festive = season !== "none";
  const hop = (shift = 0) => HOP[(frame + shift) % HOP.length]!;
  const hover = HOVER[(frame >> 1) % HOVER.length]!;

  const worker = (i: 0 | 1 | 2, x: number, y: number, left = false) =>
    put(facing(WORKER[(frame + i) % 2]!, left), x, y, WORKER_COLORS[i]);
  const guard = (x: number, y: number, left = false, flapping = true) => {
    put(facing(WINGS[flapping ? frame % 2 : 0]!, left), x + (left ? 7 : 1), y - 2);
    put(facing(frame % 28 < 2 ? BEE_BLINK : BEE, left), x, y);
    if (festive) put(facing(HAT, left), x + (left ? 0 : 8), y - 2);
  };
  const hive = (door?: "R" | "G") => {
    const top = BEE_HEIGHT - HIVE.length;
    put(HIVE, HIVE_X, top);
    if (festive) put(HIVE_SNOW, HIVE_X, top - 1);
    if (!door) return;
    for (let y = BEE_HEIGHT - 5; y < BEE_HEIGHT; y += 2) for (let x = 0; x < 6; x++) dot(DOOR_X + x, y, door);
  };

  if (festive) {
    for (let i = 0; i < 6; i++) {
      dot((i * 23 + (frame >> 3) + (i % 3)) % BEE_WIDTH, (i * 11 + (frame >> 1)) % (BEE_HEIGHT + 4), "a");
    }
  }
  if (season === "new-year" && (mood === "idle" || mood === "done")) {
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
    case "working":
    case "approved": {
      // The agents go out and come back behind the hive, over the guard that turns to watch them.
      ([0, 1, 2] as const).forEach((i) => {
        const step = (frame + i * 16) % 48;
        const returning = step < 24;
        const way = returning ? step / 24 : (48 - step) / 24;
        worker(i, -8 + way * 36, 9 - Math.sin(way * Math.PI) * (1 + i * 4), !returning);
      });
      hive(mood === "approved" ? "G" : undefined);
      guard(7, GROUND - (hover > 1 ? 1 : 0), frame % 32 >= 16);
      break;
    }
    case "approval":
      hive("R");
      guard(8, GROUND, true, false);
      worker(0, 0, 22);
      worker(1, 20, 8, true);
      worker(2, 30, 6, true);
      put(ATTENTION, 9, 5 + ((frame >> 2) % 2));
      break;
    case "done":
    case "pet":
      hive();
      guard(7, GROUND - hop());
      worker(0, 0, 11 - hop());
      worker(1, 13, 7 - hop(1));
      worker(2, 28, 6 - hop(2), true);
      if (mood === "pet") put(HEART, 20, 6 - (frame % 6));
      break;
  }
  return pixels;
}

export function beeLayers(mood: BeeMood, frame: number, season: BeeSeason): { color: string; d: string }[] {
  const pixels = drawScene(mood, frame, season);
  const paths = new Map<string, string>();
  for (let y = 0; y < BEE_HEIGHT; y++) {
    for (let x = 0; x < BEE_WIDTH; ) {
      const color = pixels.get(y * BEE_WIDTH + x);
      let end = x + 1;
      while (end < BEE_WIDTH && pixels.get(y * BEE_WIDTH + end) === color) end++;
      if (color) paths.set(color, `${paths.get(color) ?? ""}M${x} ${y}h${end - x}v1h${x - end}z`);
      x = end;
    }
  }
  return [...paths].map(([color, d]) => ({ color, d }));
}
