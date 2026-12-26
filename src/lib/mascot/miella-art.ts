/**
 * Miella, the Nirlo bee, seen from the front: the bust shown where a decision waits for the person.
 * The small bees are the agents, one colour each. Pure drawing, no React, like `bee-art.ts`.
 */

export type MiellaMood = "waiting" | "happy";
export type AgentBeeColor = "blue" | "violet" | "green";
export type SpriteLayer = { color: string; d: string };

export const MIELLA_SIZE = 40;
export const AGENT_BEE_WIDTH = 8;
export const AGENT_BEE_HEIGHT = 5;

const COLORS: Record<string, string> = {
  R: "#ef4444",
  o: "#4a3f35",
  Y: "#fbbf24",
  S: "#e59f10",
  L: "#fde08a",
  k: "#1d1a18",
  t: "#ffffff",
  a: "#bcd7f5",
  p: "#f2a7a0",
  F: "#fff3d0",
  f: "#f3dca0",
};

const WAITING: readonly string[] = [
  "...........RRR............RRR...........",
  "...........RRR............RRR...........",
  "...........RRo............oRR...........",
  "..............o..........o..............",
  "..............o..........o..............",
  "...............o........o...............",
  "...............o..oooo..o...............",
  "..............oooooooooooo..............",
  "............ooYYYooooooYYSoo............",
  "...........oLLLLLooooooYYYYSo...........",
  "..........oYYYYYYYooooYYYYYYSo..........",
  ".........oLLLYYYYYYYYYYYYYYYSSo.........",
  "........oYYYYYYYYYYYYYYYYYYYYSSo........",
  "........oYYYYYYYYYYYYYYYYYYYYSSo........",
  ".......oYYYYYkkYYYYYYYYYYkkYYSSSo.......",
  ".......oYYYYkktkYYYYYYYYkktkYSSSo.......",
  ".......oYYYYkktkYYYYYYYYkktkYSSSo.......",
  "...aaaaoYYYYkkkkYYYYYYYYkkkkYSSSoaaaa...",
  "..attttoYYYYkkkkYYYYYYYYkkkkYSSSotttta..",
  "..attttoYYYYYkkYYYYYYYYYYkkYYSSSotttta..",
  ".atttttoSpppYYYYYYYYYYYYYYYYpppSottttta.",
  ".attttttopppYYYYYYYYYYYYYYYYpppotttttta.",
  ".attttttoSYYYYYYYYkkkkYYYYYSSSSotttttta.",
  "attttttttoSSYYYYYYYYYYYYYSSSSSotttttttta",
  "atttttttttoSSYYYYYYYYYYYSSSSSottttttttta",
  "attttttttttoSSSSSYYYSSSSSSSSotttttttttta",
  "attttttttttaFFfFFFFfFFFFfFFFatttttttttta",
  ".attttttttFFFfFFFFfFFFFfFFFFfFtttttttta.",
  ".attttttttFFfFFFFfFFFFfFFFFfFFtttttttta.",
  ".attttttttFfFFFFfFFFFfFFFFfFFFtttttttta.",
  "..atttttta.offfffffRRfffffffo.atttttta..",
  "..attttttaoYYffYffRRRRffYffSSoatttttta..",
  "...aaaaaa.oYYYYYYYRRRRYYYYYSSo.aaaaaa...",
  ".........oYYYYYYYYYRRYYYYYYSSSo.........",
  ".........oYYYYYYYYYYYYYYYYYSSSo.........",
  "........oooooooooooooooooooooooo........",
  "........oooooooooooooooooooooooo........",
  "........oooooooooooooooooooooooo........",
  "........oYYYYYYYYYYYYYYYYYYSSSSo........",
  "........oYYYYYYYYYYYYYYYYYYSSSSo........",
];

/** The rows of the face that change when nothing waits. */
const HAPPY_ROWS: Record<number, string> = {
  14: ".......oYYYYYYYYYYYYYYYYYYYYYSSSo.......",
  15: ".......oYYYYYYYYYYYYYYYYYYYYYSSSo.......",
  16: ".......oYYYYYkkYYYYYYYYYYkkYYSSSo.......",
  17: "...aaaaoYYYYkYYkYYYYYYYYkYYkYSSSoaaaa...",
  18: "..attttoYYYYkYYkYYYYYYYYkYYkYSSSotttta..",
  19: "..attttoYYYYYYYYYYYYYYYYYYYYYSSSotttta..",
  21: ".attttttopppYYYYYkYYYYkYYYYYpppotttttta.",
  23: "attttttttoSSYYYYYYYRRYYYYSSSSSotttttttta",
};

const AGENT_BEE: readonly string[] = [".aa.....", "..ta....", ".fFfFff.", "ffFfFfkf", ".fFfFff."];
const AGENT_COLORS: Record<AgentBeeColor, Record<string, string>> = {
  blue: { f: "#6d9bf5", F: "#3f6fd1" },
  violet: { f: "#a78bfa", F: "#7a5bd6" },
  green: { f: "#3cc79a", F: "#22926e" },
};

/** The bee of each source in the activity log. An account change is the person's own act: no bee. */
export const SOURCE_BEES: Partial<Record<string, AgentBeeColor>> = {
  chat: "blue",
  autopilot: "violet",
  "claude-code": "green",
};

/** One SVG path per colour: sharp at any size, and no image file. */
function spriteLayers(rows: readonly string[], colors: Record<string, string>): SpriteLayer[] {
  const paths = new Map<string, string>();
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      let end = x + 1;
      while (end < row.length && row[end] === row[x]) end++;
      const color = colors[row[x]!];
      if (color) paths.set(color, `${paths.get(color) ?? ""}M${x} ${y}h${end - x}v1h${x - end}z`);
      x = end;
    }
  });
  return [...paths].map(([color, d]) => ({ color, d }));
}

export function miellaLayers(mood: MiellaMood): SpriteLayer[] {
  const rows = mood === "happy" ? WAITING.map((row, y) => HAPPY_ROWS[y] ?? row) : WAITING;
  return spriteLayers(rows, COLORS);
}

export function agentBeeLayers(color: AgentBeeColor): SpriteLayer[] {
  return spriteLayers(AGENT_BEE, { ...COLORS, ...AGENT_COLORS[color] });
}
