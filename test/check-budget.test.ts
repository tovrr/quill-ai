import type TypeScript from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const slow = vi.hoisted(() => ({ file: "" }));
// Reading the imports of a file that holds this text never ends; its syntax was read before.
vi.mock("typescript", async (importOriginal) => {
  const real = (await importOriginal<{ default: typeof TypeScript }>()).default;
  const preProcessFile: typeof real.preProcessFile = (text, ...rest) => {
    if (slow.file && text.includes(slow.file)) for (;;);
    return real.preProcessFile(text, ...rest);
  };
  return { default: { ...real, preProcessFile } };
});

import { CREATION_CHECK_MS, shouldAcceptValidationRepair } from "@/lib/chat/two-pass-builder";
import { validateGeneratedModule, validatePageScripts, VALIDATION_LIMITS } from "@/lib/tools/validator";

const BROKEN = "const a = ;";

beforeEach(async () => {
  slow.file = "";
  await validateGeneratedModule({ "a.ts": BROKEN }, false, { leftMs: 60_000 });
});
afterEach(() => vi.restoreAllMocks());

describe("the time of a check", () => {
  it("is one second, and three for all the checks of a creation", () => {
    expect([VALIDATION_LIMITS.maxMs, CREATION_CHECK_MS]).toEqual([1_000, 3_000]);
  });

  it("is one second when the caller gives no budget", async () => {
    slow.file = "SLOW";
    const start = performance.now();
    await expect(validateGeneratedModule({ "b.ts": "// SLOW" })).rejects.toThrow();
    expect(performance.now() - start).toBeGreaterThan(900);
    expect(performance.now() - start).toBeLessThan(2_500);
  });

  it("is taken from one budget by every check", async () => {
    const budget = { leftMs: 1_000 };
    await validateGeneratedModule({ "a.ts": BROKEN }, false, budget);
    const afterOne = budget.leftMs;
    expect(afterOne).toBeLessThan(1_000);
    await validatePageScripts("<script>let a = 'it's';</script>", budget);
    expect(budget.leftMs).toBeLessThan(afterOne);
    slow.file = "SLOW";
    budget.leftMs = 100;
    await expect(validateGeneratedModule({ "b.ts": "// SLOW" }, false, budget)).rejects.toThrow();
    expect(budget.leftMs).toBeLessThanOrEqual(1);
    await expect(validateGeneratedModule({ "b.ts": "// SLOW" }, false, budget)).rejects.toThrow();
  });

  it("keeps, when it ends, the issues of the files read to their end, and no other", async () => {
    slow.file = "SLOW";
    const files = { "a.ts": BROKEN, "b.ts": `${BROKEN} // SLOW`, "c.ts": BROKEN };
    const stopped = await validateGeneratedModule(files, false, { leftMs: 500 });
    expect(stopped).toMatchObject({ success: false, isPartial: true, checkedFiles: 1, totalIssues: 1 });
    expect(stopped.issues?.map((issue) => issue.file)).toEqual(["a.ts"]);
    slow.file = "";
    const whole = await validateGeneratedModule(files, false, { leftMs: 60_000 });
    expect(whole.isPartial).toBeUndefined();
    expect(whole.issues).toEqual(expect.arrayContaining(stopped.issues!));
    expect(shouldAcceptValidationRepair(whole, stopped)).toBe(false);
  });

  it("reports nothing when it ends before any issue", async () => {
    slow.file = "SLOW";
    await expect(validateGeneratedModule({ "a.ts": "export {};", "b.ts": `${BROKEN} // SLOW` }, false, { leftMs: 300 })).rejects.toThrow();
  });

  it("is enough for an ordinary project of 80 files, at the first check", async () => {
    vi.resetModules();
    const { validateGeneratedModule: first } = await import("@/lib/tools/validator");
    const part = (i: number) => `import { useState } from "react";
${i ? `import Part${i - 1} from "./Part${i - 1}";` : ""}
type Props = { title: string; items?: { id: number; label: string }[] };
export default function Part${i}({ title, items = [] }: Props) {
  const [open, setOpen] = useState<number | null>(null);
${Array.from({ length: 12 }, (_, k) => `  const total${k} = items.filter((item) => item.id % ${k + 2} === 0).map((item) => item.label.trim()).join(", ");`).join("\n")}
  return (
    <section className="mx-auto max-w-5xl px-6 py-12">
      <h2 className="text-2xl font-semibold">{title}</h2>
${Array.from({ length: 12 }, (_, k) => `      <button className="rounded border px-3 py-1" onClick={() => setOpen(open === ${k} ? null : ${k})}>{total${k} || "Part ${k}"}</button>`).join("\n")}
      ${i ? `<Part${i - 1} title="Next" />` : ""}
    </section>
  );
}
`;
    const files = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`src/Part${i}.tsx`, part(i)]));
    const budget = { leftMs: CREATION_CHECK_MS };
    expect(await first(files, true, budget)).toMatchObject({ success: true, checkedFiles: 80 });
    expect(budget.leftMs).toBeGreaterThan(0);
  }, 10_000);
});
