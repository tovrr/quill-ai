/**
 * The rules an agent outside Nirlo follows (today: the Claude Code plugin). Its commands that need
 * care are found on the user's computer (integrations/claude-code/scripts/risks.mjs).
 */

export const AGENT_RISKS = ["push", "delete", "deploy"] as const;
export type AgentRisk = (typeof AGENT_RISKS)[number];

/** `always` leaves the action to the agent's own permission rules: Nirlo never frees it by itself. */
export const RULE_LEVELS = ["always", "ask", "never"] as const;
export type RuleLevel = (typeof RULE_LEVELS)[number];

export type AgentRules = Record<AgentRisk, RuleLevel>;

/** How long an action waits for its owner's answer. After that it is refused. */
export const REQUEST_WAIT_MS = 5 * 60 * 1000;

/** Requests per user and per day; the ones after are refused without asking. */
export const REQUESTS_PER_DAY = 200;

/** Why Nirlo refused an action by itself, written in the activity log. */
export const NO_ANSWER = "No answer in time";
export const LIMIT_REACHED = "Daily limit of approvals reached";

/** The reason to show next to a refused action, when there is one. */
export function refusalReason(row: { source: string; status: string; error: string | null }) {
  if (row.source !== "claude-code" || row.status !== "denied") return null;
  return ([NO_ANSWER, LIMIT_REACHED] as const).find((reason) => reason === row.error) ?? null;
}

/** The stored rules, with `ask` for what its owner did not choose or for a value not known here. */
export function agentRules(stored: unknown): AgentRules {
  const rules = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const level = (risk: AgentRisk) => RULE_LEVELS.find((known) => known === rules[risk]) ?? "ask";
  return { push: level("push"), delete: level("delete"), deploy: level("deploy") };
}

export type AgentDecision = "pass" | "ask" | "refused" | "stopped";

/** The strictest rule wins when a command does several things. */
export function decide(control: { rules: unknown; stoppedAt: Date | null } | undefined, risks: readonly AgentRisk[]): AgentDecision {
  if (control?.stoppedAt) return "stopped";
  const rules = agentRules(control?.rules);
  const levels = risks.map((risk) => rules[risk]);
  if (levels.includes("never")) return "refused";
  return levels.includes("ask") ? "ask" : "pass";
}

/** What the Approvals page gets from GET /api/me/agents. */
export type ControlledAgent = { id: string; name: string; lastUsedAt: string | null; stopped: boolean; rules: AgentRules };
export type WaitingRequest = {
  id: string;
  agentId: string;
  agentName: string;
  tool: string;
  risks: AgentRisk[];
  lines: string[];
  /** Where the command runs, when the agent told it. */
  folder: string | null;
  expiresAt: string;
};
export type AgentsState = {
  agents: ControlledAgent[];
  requests: WaitingRequest[];
  /** False on Free: no rules, no new stop. What is already stopped or waiting can still be released. */
  canControl: boolean;
};
