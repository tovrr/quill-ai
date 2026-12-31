import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

// A static render runs no effect. The component is called as a function instead, on hooks that keep
// their values from one call to the next.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], next: 0, effects: [] as (() => void)[], effectSeen: false }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    const slot = hooks.next++;
    if (!(slot in hooks.values)) hooks.values[slot] = initial;
    return [hooks.values[slot], (value: unknown) => void (hooks.values[slot] = value)];
  },
  useEffect: (effect: () => void) => {
    if (!hooks.effectSeen) hooks.effects.push(effect);
    hooks.effectSeen = true;
  },
}));

import { ProSaleNotice } from "@/components/pricing/ProSaleNotice";

type Shown = { asked: boolean; saving: boolean; failed: boolean; onChange: () => Promise<void> };
const fetchMock = vi.fn();
const settled = () => new Promise((resolve) => setTimeout(resolve));

/** What is on screen now: the props of the button, or null when nothing is shown. */
function shown(onlyIfAsked = false): Shown | null {
  hooks.next = 0;
  const element = ProSaleNotice({ email: "ana@example.com", onlyIfAsked }) as ReactElement<Shown> | null;
  return element && element.props;
}

async function open(onlyIfAsked = false) {
  shown(onlyIfAsked);
  hooks.effects.forEach((effect) => effect());
  await settled();
  return shown(onlyIfAsked);
}

beforeEach(() => {
  Object.assign(hooks, { values: [], next: 0, effects: [], effectSeen: false });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

it("is hidden until the server has answered", async () => {
  let answer = (_: Response) => {};
  fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
  expect(await open()).toBeNull();
  answer(Response.json({ on: false }));
  await settled();
  expect(shown()).toMatchObject({ asked: false });
});

it("stays hidden when the request cannot be read: no table, or no network", async () => {
  fetchMock.mockResolvedValue(Response.json({ error: "Not available" }, { status: 503 }));
  expect(await open()).toBeNull();
  Object.assign(hooks, { values: [], effects: [], effectSeen: false });
  fetchMock.mockRejectedValue(new Error("offline"));
  expect(await open()).toBeNull();
});

it.each([
  [false, null],
  [true, { asked: true }],
])("in Settings, with a request kept: %s", async (on, expected) => {
  fetchMock.mockResolvedValue(Response.json({ on }));
  const view = await open(true);
  if (expected) expect(view).toMatchObject(expected);
  else expect(view).toBeNull();
});

it.each([
  [false, "POST"],
  [true, "DELETE"],
])("asked before: %s, the click sends %s and shows the new state", async (on, method) => {
  fetchMock.mockResolvedValueOnce(Response.json({ on })).mockResolvedValueOnce(Response.json({ on: !on }));
  const click = (await open())!.onChange();
  expect(shown()).toMatchObject({ saving: true });
  await click;
  expect(fetchMock).toHaveBeenLastCalledWith("/api/me/pro-notice", expect.objectContaining({ method }));
  expect(shown()).toMatchObject({ asked: !on, saving: false, failed: false });
});

it.each([false, true])("a failed change keeps the state (asked: %s) and says so", async (on) => {
  fetchMock.mockResolvedValueOnce(Response.json({ on })).mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await (await open())!.onChange();
  expect(shown()).toMatchObject({ asked: on, saving: false, failed: true });
});
