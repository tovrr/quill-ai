import vm from "vm";

const CALL = new vm.Script("run()");

/**
 * Runs synchronous work and throws when it takes longer than `ms`. The work is ours: generated code
 * is only read by it, never run.
 */
export function withinTime<T>(ms: number, work: () => T): T {
  const done: { value?: T } = {};
  CALL.runInContext(vm.createContext({ run: () => void (done.value = work()) }), { timeout: ms });
  return done.value as T;
}

export const isOverTime = (error: unknown) => (error as { code?: unknown } | null)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT";
