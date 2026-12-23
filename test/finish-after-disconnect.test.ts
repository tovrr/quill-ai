import { beforeEach, describe, expect, it, vi } from "vitest";

const scope = vi.hoisted(() => ({ kept: [] as Array<Promise<unknown>>, inRequest: true }));
vi.mock("next/server", () => ({
  after: (task: Promise<unknown>) => {
    scope.kept.push(task);
    if (!scope.inRequest) throw new Error("outside a request scope");
  },
}));

import { finishAfterDisconnect } from "@/lib/chat/finish-after-disconnect";

/** Gives 1 to 5, one per read, then runs `onEnd`. */
function source(onEnd: () => void) {
  let n = 0;
  return new ReadableStream<number>({
    async pull(controller) {
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (n === 5) {
        onEnd();
        controller.close();
      } else controller.enqueue(++n);
    },
  });
}

beforeEach(() => {
  scope.kept = [];
  scope.inRequest = true;
});

describe("finishAfterDisconnect", () => {
  it("gives the client the whole answer", async () => {
    const values: number[] = [];
    for await (const value of finishAfterDisconnect(source(() => {}))) values.push(value);
    expect(values).toEqual([1, 2, 3, 4, 5]);
  });

  it("ends the answer when the client leaves, and keeps the function alive until then", async () => {
    const onEnd = vi.fn();
    const reader = finishAfterDisconnect(source(onEnd)).getReader();
    await reader.read();
    void reader.cancel();
    expect(onEnd).not.toHaveBeenCalled();
    await scope.kept[0];
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("leaves an error to the client's copy, and works outside a request", async () => {
    scope.inRequest = false;
    const failing = new ReadableStream({ start: (controller) => controller.error(new Error("provider down")) });
    const stream = finishAfterDisconnect(failing);
    await expect(scope.kept[0]).resolves.toBeUndefined();
    await expect(stream.getReader().read()).rejects.toThrow("provider down");
  });
});
