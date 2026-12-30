-- Answers of the AI reported by users (src/lib/data/answer-reports.ts).
--
-- Equivalent of `npm run db:push` for this change. Run it once on the production database,
-- before the pull request is merged. If it is not run yet, a report is refused and the window
-- says that it was not sent.
--
-- Idempotent: safe to run twice. It reads and changes no existing row.

CREATE TABLE IF NOT EXISTS "answer_report" (
  "id" text PRIMARY KEY NOT NULL,
  "userId" text
    CONSTRAINT "answer_report_userId_user_id_fk" REFERENCES "user" ("id") ON DELETE CASCADE,
  "reason" varchar NOT NULL,
  "answer" text NOT NULL,
  "createdAt" timestamp NOT NULL
);

CREATE INDEX IF NOT EXISTS "answer_report_user_idx" ON "answer_report" ("userId");
CREATE INDEX IF NOT EXISTS "answer_report_created_idx" ON "answer_report" ("createdAt");
