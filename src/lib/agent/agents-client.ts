import type { AgentRules, AgentsState } from "@/lib/agent/control";

/** The user's agents and what waits for them. Throws when they cannot be loaded. */
export async function loadAgents(): Promise<AgentsState> {
  const res = await fetch("/api/me/agents", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load the agents");
  return (await res.json()) as AgentsState;
}

async function send(url: string, method: "POST" | "PATCH", body: unknown): Promise<number> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return res?.status ?? 0;
}

/** `closed`: the action did not wait any more, so the answer changes nothing. */
export async function answerRequest(id: string, approved: boolean): Promise<"ok" | "closed" | "failed"> {
  const status = await send(`/api/me/agent-requests/${encodeURIComponent(id)}`, "POST", { approved });
  return status === 200 ? "ok" : status === 409 ? "closed" : "failed";
}

export async function changeAgent(id: string, change: { stopped: boolean } | { rules: AgentRules }): Promise<boolean> {
  return (await send(`/api/me/agents/${encodeURIComponent(id)}`, "PATCH", change)) === 200;
}
