-- Accounts that asked to be told when Pro goes on sale (src/lib/data/pro-sale-notices.ts).
--
-- Equivalent of `npm run db:push` for this change. Run it once on the production database,
-- before the pull request is merged. If it is not run yet, the "Notify me" button stays hidden
-- and nothing else changes.
--
-- Idempotent: safe to run twice. It reads and changes no existing row.

CREATE TABLE IF NOT EXISTS "pro_sale_notice" (
  "userId" text PRIMARY KEY NOT NULL
    CONSTRAINT "pro_sale_notice_userId_user_id_fk" REFERENCES "user" ("id") ON DELETE CASCADE,
  "locale" varchar NOT NULL,
  "createdAt" timestamp NOT NULL
);
