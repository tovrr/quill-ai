-- Approve and stop an agent that runs outside Nirlo (src/lib/data/agent-control.ts).
--
-- Equivalent of `npm run db:push` for this change. Run it once on the production database,
-- before the pull request is merged. If it is not run yet, Claude Code goes on with its own
-- permission rules, and the Approvals page shows its agents as unavailable.
--
-- Idempotent: safe to run twice. It reads and changes no existing row.

CREATE TABLE IF NOT EXISTS "agent_control" (
  "keyId" text PRIMARY KEY NOT NULL
    CONSTRAINT "agent_control_keyId_user_api_key_id_fk" REFERENCES "user_api_key" ("id") ON DELETE CASCADE,
  "rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "stoppedAt" timestamp
);

CREATE TABLE IF NOT EXISTS "agent_request" (
  "id" text PRIMARY KEY NOT NULL,
  "keyId" text NOT NULL
    CONSTRAINT "agent_request_keyId_user_api_key_id_fk" REFERENCES "user_api_key" ("id") ON DELETE CASCADE,
  "userId" text NOT NULL
    CONSTRAINT "agent_request_userId_user_id_fk" REFERENCES "user" ("id") ON DELETE CASCADE,
  "sessionId" varchar,
  "tool" varchar NOT NULL,
  "risks" jsonb NOT NULL,
  "lines" jsonb NOT NULL,
  "status" varchar NOT NULL,
  "createdAt" timestamp NOT NULL,
  "expiresAt" timestamp NOT NULL
);

CREATE INDEX IF NOT EXISTS "agent_request_user_status_idx" ON "agent_request" ("userId", "status");
CREATE INDEX IF NOT EXISTS "agent_request_key_idx" ON "agent_request" ("keyId");
