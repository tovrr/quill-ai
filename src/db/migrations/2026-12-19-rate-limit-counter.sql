-- Shared rate limit counters in Postgres, used when Upstash is not configured
-- (src/lib/observability/rate-limit-postgres.ts).
--
-- Equivalent of `npm run db:push` for this change. Run it once on the production database,
-- before the pull request is merged. Nothing breaks if it is not run yet: a failed counter
-- query falls back to the previous per-instance counters.
--
-- Idempotent: safe to run twice.

CREATE TABLE IF NOT EXISTS "rate_limit_counter" (
  "key" text PRIMARY KEY NOT NULL,
  "count" integer NOT NULL,
  "resetAt" timestamp NOT NULL
);

CREATE INDEX IF NOT EXISTS "rate_limit_counter_reset_at_idx" ON "rate_limit_counter" ("resetAt");
