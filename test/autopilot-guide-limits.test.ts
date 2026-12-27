import { expect, it } from "vitest";
import { ACTIVE_WORKFLOW_LIMITS } from "@/lib/autopilot/active-limit";
import { GUIDES } from "@/lib/docs/guides";

it("the Autopilot guide gives the real limits on active workflows", () => {
  const { free, pro } = ACTIVE_WORKFLOW_LIMITS;
  const points = GUIDES.find((guide) => guide.slug === "autopilot")?.blocks.flatMap((block) => block.points ?? []);
  expect(points).toContain(`You can have up to ${free} active workflows on Free and ${pro} on Pro. Dry runs count too.`);
  expect(points).toContain(
    `If you move from Pro to Free, or when your trial ends, your active workflows keep running, within the usage limits of Free. To start another one, you must have fewer than ${free} active.`,
  );
});
