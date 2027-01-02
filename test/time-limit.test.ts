import { describe, expect, it, vi } from "vitest";
import { isOverTime, withinTime } from "@/lib/tools/time-limit";

const caught = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error;
  }
};

describe("withinTime", () => {
  it("returns what the work returns, and throws what it throws", () => {
    expect(withinTime(1_000, () => [1])).toEqual([1]);
    const error = caught(() => withinTime(1_000, () => { throw new RangeError("deep"); }));
    expect(error).toBeInstanceOf(RangeError);
    expect(isOverTime(error)).toBe(false);
    for (const other of [null, undefined, "x"]) expect(isOverTime(other)).toBe(false);
  });

  it("stops at its limit, also inside another limit", () => {
    const endless = () => { for (;;); };
    expect(isOverTime(caught(() => withinTime(50, endless)))).toBe(true);
    expect(withinTime(5_000, () => isOverTime(caught(() => withinTime(50, endless))))).toBe(true);
    expect(isOverTime(caught(() => withinTime(50, () => caught(() => withinTime(5_000, endless)))))).toBe(true);
  }, 2_000);

  it("leaves a config as it is when its conversion is stopped", async () => {
    vi.resetModules();
    vi.doMock("@/lib/tools/time-limit", () => ({ isOverTime, withinTime: () => withinTime(1, () => { for (;;); }) }));
    const { withReadableNextConfig } = await import("@/lib/builder/next-config");
    const files = { "package.json": '{"dependencies":{"next":"14"}}', "next.config.ts": "export default {};" };
    expect(await withReadableNextConfig<string>(files)).toBe(files);
  });

  it("gives an exported React app one second, and a config half of one", async () => {
    vi.resetModules();
    const limits: number[] = [];
    const stop = (ms: number) => {
      limits.push(ms);
      return withinTime(1, () => { for (;;); });
    };
    vi.doMock("@/lib/tools/time-limit", () => ({ isOverTime, withinTime: stop }));
    const { toViteProject } = await import("@/lib/builder/vite-project");
    const { withReadableNextConfig } = await import("@/lib/builder/next-config");
    const app = { "src/App.jsx": "export default function App() { return <p>Hi</p>; }" };
    const error = await toViteProject(app, { title: "Hi", entry: "src/App.jsx", styles: { head: "", body: "" } } as never).catch((e: unknown) => e);
    expect(isOverTime(error)).toBe(true);
    await withReadableNextConfig<string>({ "package.json": '{"dependencies":{"next":"14"}}', "next.config.ts": "export default {};" });
    expect(limits).toEqual([1_000, 500]);
  });
});
