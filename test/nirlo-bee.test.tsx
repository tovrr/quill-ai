import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppearancePanel } from "@/components/settings/PreferencePanels";
import { wasJustApproved } from "@/lib/chat/open-conversation";
import { BEE_HEIGHT, BEE_WIDTH, beeLayers, beeMood, beeSeason, type BeeMood, type BeeSeason } from "@/lib/mascot/bee-art";
import { DEFAULT_SETTINGS } from "@/lib/ui-settings";

vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", setTheme: () => {} }) }));

const MOODS: BeeMood[] = ["idle", "typing", "working", "approved", "approval", "done", "pet"];
const SEASONS: BeeSeason[] = ["none", "winter", "new-year"];
const quiet = { waitsForApproval: false, approved: false, working: false, ended: false };

describe("beeLayers", () => {
  it("draws every mood inside the picture, in known colours", () => {
    // One assertion at the end: one per pixel run takes seconds.
    const wrong: string[] = [];
    for (const mood of MOODS) {
      for (const season of SEASONS) {
        for (let frame = 0; frame < 120; frame++) {
          for (const { color, d } of beeLayers(mood, frame, season)) {
            const where = `${mood}, ${season}, frame ${frame}, ${color}`;
            if (!/^#[0-9a-f]{6}$/.test(color)) wrong.push(where);
            for (const [run, x, y, width] of d.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
              if (Number(x) + Number(width) > BEE_WIDTH || Number(y) >= BEE_HEIGHT) wrong.push(`${where}, ${run}`);
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("closes the door in red while an approval waits, and opens it in green once given", () => {
    const door = (mood: BeeMood, color: string) =>
      beeLayers(mood, 4, "none").some((layer) => layer.color === color && layer.d.includes(`M29 ${BEE_HEIGHT - 5}h6`));
    expect(door("approval", "#ef4444")).toBe(true);
    expect(door("approved", "#22b07d")).toBe(true);
    expect(door("idle", "#ef4444")).toBe(false);
    expect(door("working", "#22b07d")).toBe(false);
  });
});

describe("beeSeason", () => {
  it("snows from 1 December to 6 January, with fireworks around midnight", () => {
    const season = (month: number, day: number) => beeSeason(new Date(2026, month - 1, day, 12));
    expect(season(11, 30)).toBe("none");
    expect(season(12, 1)).toBe("winter");
    expect(season(12, 31)).toBe("new-year");
    expect(season(1, 1)).toBe("new-year");
    expect(season(1, 6)).toBe("winter");
    expect(season(1, 7)).toBe("none");
  });
});

describe("beeMood", () => {
  it("puts a waiting approval first", () => {
    expect(beeMood({ waitsForApproval: true, approved: true, working: true, ended: true })).toBe("approval");
    expect(beeMood({ ...quiet, working: true })).toBe("working");
    expect(beeMood({ ...quiet, working: true, approved: true })).toBe("approved");
    expect(beeMood({ ...quiet, ended: true })).toBe("done");
    expect(beeMood(quiet)).toBe("idle");
  });
});

describe("wasJustApproved", () => {
  const answer = (approved: boolean, state = "approval-responded") => [{ parts: [{ state, approval: { approved } }] }];
  it("is true for a yes only, until the tool answers", () => {
    expect(wasJustApproved(answer(true))).toBe(true);
    expect(wasJustApproved(answer(false))).toBe(false);
    expect(wasJustApproved(answer(true, "output-available"))).toBe(false);
    expect(wasJustApproved([])).toBe(false);
  });
});

describe("bee setting", () => {
  it("is on by default and can be switched off in Appearance", () => {
    expect(DEFAULT_SETTINGS.showMascot).toBe(true);
    const html = renderToStaticMarkup(<AppearancePanel settings={DEFAULT_SETTINGS} update={() => {}} />);
    expect(html).toContain('aria-label="Nirlo bee"');
  });
});
