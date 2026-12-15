-- Tool approvals: the primary key of "tool_approval_use" becomes (userId, chatId, approvalId)
-- instead of approvalId alone (follow-up to the approvals PR).
--
-- Equivalent of `npm run db:push` for this change. Run it once, on the production database,
-- after the pull request is merged. Nothing breaks before it is run: no registered tool asks
-- for an approval today, so the code never writes to this table yet. It must be run before
-- any tool is registered with approval: "required".
--
-- Idempotent: it creates the table when it is missing, and otherwise swaps the old primary
-- key for the new one. Existing rows keep their values; the new key is wider, so no row can
-- conflict with another.

CREATE TABLE IF NOT EXISTS "tool_approval_use" (
  "approvalId" text NOT NULL,
  "userId" text NOT NULL,
  "chatId" text NOT NULL,
  "approved" boolean NOT NULL,
  "createdAt" timestamp DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tool_approval_use_pk" PRIMARY KEY ("userId", "chatId", "approvalId")
);

-- Table created by the first approvals PR: drop its single-column key, add the scoped one.
ALTER TABLE "tool_approval_use" DROP CONSTRAINT IF EXISTS "tool_approval_use_pkey";

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tool_approval_use'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE "tool_approval_use"
      ADD CONSTRAINT "tool_approval_use_pk" PRIMARY KEY ("userId", "chatId", "approvalId");
  END IF;
END $$;

-- Same names as `npm run db:push` (drizzle) would use, so a later push finds nothing to change.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tool_approval_use'::regclass AND contype = 'f'
  ) THEN
    ALTER TABLE "tool_approval_use"
      ADD CONSTRAINT "tool_approval_use_chatId_chat_id_fk" FOREIGN KEY ("chatId")
      REFERENCES "public"."chat"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "tool_approval_use_chat_idx" ON "tool_approval_use" USING btree ("chatId");
