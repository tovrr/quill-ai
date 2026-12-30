-- Alerts on the user's devices (src/lib/data/push-subscriptions.ts).
--
-- Equivalent of `npm run db:push` for this change. Run it once on the production database,
-- before the pull request is merged. If it is not run yet, turning alerts on fails with a
-- message and nothing else changes: workflows and approvals work as before.
--
-- Idempotent: safe to run twice. It reads and changes no existing row.

CREATE TABLE IF NOT EXISTS "push_subscription" (
  "endpoint" text PRIMARY KEY NOT NULL,
  "sessionId" text NOT NULL
    CONSTRAINT "push_subscription_sessionId_session_id_fk" REFERENCES "session" ("id") ON DELETE CASCADE,
  "p256dh" text NOT NULL,
  "auth" text NOT NULL,
  "locale" varchar NOT NULL,
  "createdAt" timestamp NOT NULL
);

CREATE INDEX IF NOT EXISTS "push_subscription_session_idx" ON "push_subscription" ("sessionId");
