-- Agent action log (roadmap "Nirlo for teams", PR 1.2): one row per tool call, approval answer
-- or audit event, for the user's read-only journal in /settings.
--
-- Equivalent of `npm run db:push` for this change. Run it once on the production database,
-- before or right after the pull request is merged. Nothing breaks before it is run: every
-- write to this table is best effort (a failed insert is ignored and the tool still runs), and
-- the /settings journal shows "unavailable" until the table exists.
--
-- Idempotent: safe to run twice.

CREATE TABLE IF NOT EXISTS "agent_action_log" (
  "id" text PRIMARY KEY NOT NULL,
  "userId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "source" varchar NOT NULL,
  "chatId" text,
  "workflowId" text,
  "requestId" varchar,
  "action" varchar NOT NULL,
  "risk" varchar,
  "status" varchar NOT NULL,
  "argsMasked" jsonb,
  "error" text,
  "durationMs" integer,
  "costUsd" double precision,
  "createdAt" timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updatedAt" timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS "agent_action_log_user_created_idx" ON "agent_action_log" ("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "agent_action_log_chat_idx" ON "agent_action_log" ("chatId");
CREATE INDEX IF NOT EXISTS "agent_action_log_workflow_idx" ON "agent_action_log" ("workflowId");
