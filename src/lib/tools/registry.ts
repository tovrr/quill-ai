import type { Schema, ToolSet } from "ai";
import type { ChatAccessEvaluationResult } from "@/lib/chat/access-gates";
import { buildSearchKnowledgeBaseTool, SEARCH_KNOWLEDGE_BASE_DESCRIPTION, searchKnowledgeBaseInputSchema } from "./knowledge-base";
import { buildRunCodeTool, RUN_CODE_DESCRIPTION, runCodeInputSchema } from "./run-code";
import { type ActionLogScope, withActionLog } from "@/lib/agent/action-log";
import { buildWebSearchTool, type ChargeSearchQuota, WEB_SEARCH_DESCRIPTION, webSearchInputSchema } from "./web-search";

/**
 * What a tool can do to the world, from least to most consequential:
 * `read` reads the user's own data, `network` reaches a third party, `exec` runs code,
 * `write` changes state.
 */
export type ToolRisk = "read" | "network" | "exec" | "write";

export type ToolRequirements = {
  /** A signed-in user: the guest does not get the tool. */
  auth: boolean;
  /** A paid plan. */
  paid: boolean;
  /** The request may execute code (policy-runtime's `canRunCode`). */
  codeExecution: boolean;
  /**
   * The user turned web search on for this request and every web-search gate passed
   * (policy-runtime, access-gates). Optional, so the specs that predate it are unchanged.
   */
  webSearch?: boolean;
};

export type ToolContext = {
  userId: string;
  canRunCode: boolean;
  tier: ChatAccessEvaluationResult["userTier"];
  /** Web search is on and allowed for this request. Absent means no. */
  webSearch?: boolean;
  /**
   * False when the server cannot search the knowledge base (isKnowledgeBaseAvailable): a tool that
   * always fails only sends the model on a detour. Absent means yes.
   */
  knowledgeBase?: boolean;
  /**
   * Set when Quill turned search on by itself: the tool charges the user's daily search quota
   * at its first search and refuses past the limit. Absent: the quota was charged up front.
   */
  chargeWebSearch?: ChargeSearchQuota;
  /**
   * The server can sign approval requests (src/lib/tools/approvals.ts). Absent means no: a
   * tool that needs an approval is then left out rather than run without one.
   */
  approvals?: boolean;
  /**
   * Log every tool call of this request in the agent action log (src/lib/agent/action-log.ts).
   * Absent means no log: the policy hash and the tests that only list tools use none.
   */
  actionLog?: ActionLogScope;
};

export type ToolSpec = {
  name: string;
  description: string;
  inputSchema: Schema<unknown>;
  risk: ToolRisk;
  requires: ToolRequirements;
  /**
   * `required`: each call waits for the user to approve it in the chat (see
   * src/lib/tools/approvals.ts). Guests never get such a tool, and neither does a request
   * the server cannot sign approvals for. Autopilot leaves these tools out.
   */
  approval: "none" | "required";
  build: (ctx: ToolContext) => ToolSet[string];
};

/** The id /api/chat gives a request that has no session; the chat route and the registry share it. */
export const GUEST_USER_ID = "guest";

/** Registration order is the order of the tools the model receives. */
export const TOOL_REGISTRY: readonly ToolSpec[] = [
  {
    name: "run_code",
    description: RUN_CODE_DESCRIPTION,
    inputSchema: runCodeInputSchema,
    risk: "exec",
    requires: { auth: true, paid: false, codeExecution: true },
    approval: "none",
    build: ({ userId }) => buildRunCodeTool(userId),
  },
  {
    name: "search_knowledge_base",
    description: SEARCH_KNOWLEDGE_BASE_DESCRIPTION,
    inputSchema: searchKnowledgeBaseInputSchema,
    risk: "read",
    requires: { auth: true, paid: false, codeExecution: false },
    approval: "none",
    build: ({ userId }) => buildSearchKnowledgeBaseTool(userId),
  },
  {
    name: "web_search",
    description: WEB_SEARCH_DESCRIPTION,
    inputSchema: webSearchInputSchema,
    risk: "network",
    requires: { auth: true, paid: false, codeExecution: false, webSearch: true },
    approval: "none",
    build: ({ chargeWebSearch }) => buildWebSearchTool(undefined, { chargeQuota: chargeWebSearch }),
  },
];

/** The single place that decides whether a request gets a tool. */
function isToolAllowed(spec: ToolSpec, ctx: ToolContext): boolean {
  if (spec.requires.auth && ctx.userId === GUEST_USER_ID) return false;
  if (spec.requires.paid && ctx.tier !== "pro") return false;
  if (spec.requires.codeExecution && !ctx.canRunCode) return false;
  if (spec.requires.webSearch && !ctx.webSearch) return false;
  // By name, not in `requires`: that is part of the Autopilot policy hash.
  if (spec.name === "search_knowledge_base" && ctx.knowledgeBase === false) return false;
  if (spec.approval === "required" && (ctx.userId === GUEST_USER_ID || !ctx.approvals)) return false;
  return true;
}

/** The specs of the tools this context may use, in registration order. */
export function selectToolSpecs(ctx: ToolContext, registry: readonly ToolSpec[] = TOOL_REGISTRY): ToolSpec[] {
  return registry.filter((spec) => isToolAllowed(spec, ctx));
}

/**
 * The tools the model may call on this request, built for this user. `registry` is the
 * list to choose from: the whole registry for a chat request, a narrower one for
 * Autopilot (see src/lib/autopilot/tool-policy.ts).
 */
export function buildToolsForRequest(ctx: ToolContext, registry: readonly ToolSpec[] = TOOL_REGISTRY): ToolSet {
  const tools: ToolSet = {};
  const risks: Record<string, string> = {};
  for (const spec of selectToolSpecs(ctx, registry)) {
    tools[spec.name] = spec.build(ctx);
    risks[spec.name] = spec.risk;
  }
  return ctx.actionLog ? withActionLog(tools, { userId: ctx.userId, risks }, ctx.actionLog) : tools;
}
