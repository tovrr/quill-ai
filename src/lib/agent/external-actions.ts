/** The actions an agent outside Nirlo reports to /api/agent/actions (today: the Claude Code plugin). */

import { z } from "zod";
import { AGENT_RISKS } from "@/lib/agent/control";
import type { NewActionRow } from "@/lib/agent/action-log";

/** Actions logged per user and per day; the ones after are refused. Keeps the log table small. */
export const EXTERNAL_ACTIONS_PER_DAY = 1000;

/** A report is a few short texts: anything larger is not one. */
export const MAX_REPORT_LENGTH = 8_000;
/** Ten lines of 500 characters, each of them escaped in JSON. */
export const MAX_CHECK_LENGTH = 40_000;

const detail = z.string().min(1).max(500).optional();

// Other fields are dropped, so a changed plugin cannot make Nirlo keep more than this.
export const externalActionSchema = z.object({
  agent: z.literal("claude-code"),
  tool: z.string().regex(/^[\w.:-]{1,200}$/),
  status: z.enum(["executed", "failed", "denied"]),
  sessionId: z.string().regex(/^[\w-]{1,100}$/).optional(),
  durationMs: z.number().int().min(0).max(2_147_483_647).optional(),
  command: detail,
  file: detail,
  url: detail,
});

/** An action the agent asks about before it runs. Sent by integrations/claude-code/scripts/guard.mjs. */
export const agentCheckSchema = z
  .object({
    agent: z.literal("claude-code"),
    tool: externalActionSchema.shape.tool,
    sessionId: externalActionSchema.shape.sessionId,
    risks: z.array(z.enum(AGENT_RISKS)).max(AGENT_RISKS.length).default([]),
    lines: z.array(z.string().min(1).max(500)).max(10).default([]),
    folder: detail,
    /** The agent reports an action refused by a stop to /api/agent/actions itself, with its details. */
    reportsStop: z.boolean().optional(),
  })
  // Nobody can approve what is not shown.
  .refine((check) => check.risks.length === 0 || check.lines.length > 0);

export type ExternalAction = z.infer<typeof externalActionSchema>;

/** The log row of a report. recordAction masks the secrets it recognises before it is stored. */
export function externalActionRow(userId: string, action: ExternalAction): NewActionRow {
  const { command, file, url } = action;
  const args = Object.fromEntries(Object.entries({ command, file, url }).filter(([, value]) => value !== undefined));
  return {
    userId,
    source: action.agent,
    requestId: action.sessionId ?? null,
    action: action.tool,
    status: action.status,
    argsMasked: args,
    durationMs: action.durationMs ?? null,
  };
}

/** The command, file or address of an agent's action, shown under its name in the journal. */
export function externalActionDetail(row: { source: string; argsMasked: unknown }): string | null {
  if (row.source !== "claude-code" || !row.argsMasked || typeof row.argsMasked !== "object") return null;
  const { command, file, url, lines } = row.argsMasked as Record<string, unknown>;
  const shown = command ?? file ?? url ?? (Array.isArray(lines) ? lines.join(" … ") : null);
  return typeof shown === "string" ? shown : null;
}
