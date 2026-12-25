/** The actions an agent outside Nirlo reports to /api/agent/actions (today: the Claude Code plugin). */

import { z } from "zod";
import type { NewActionRow } from "@/lib/agent/action-log";

/** Actions logged per user and per day; the ones after are refused. Keeps the log table small. */
export const EXTERNAL_ACTIONS_PER_DAY = 1000;

/** A report is a few short texts: anything larger is not one. */
export const MAX_REPORT_LENGTH = 8_000;

const detail = z.string().min(1).max(500).optional();

// Other fields are dropped, so a changed plugin cannot make Nirlo keep more than this.
export const externalActionSchema = z.object({
  agent: z.literal("claude-code"),
  tool: z.string().regex(/^[\w.:-]{1,200}$/),
  status: z.enum(["executed", "failed"]),
  sessionId: z.string().regex(/^[\w-]{1,100}$/).optional(),
  durationMs: z.number().int().min(0).max(2_147_483_647).optional(),
  command: detail,
  file: detail,
  url: detail,
});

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
  const { command, file, url } = row.argsMasked as Record<string, unknown>;
  const shown = command ?? file ?? url;
  return typeof shown === "string" ? shown : null;
}
