-- Read-only link of a chat, made and turned off by its owner (src/lib/data/chat-shares.ts).
--
-- Equivalent of `npm run db:push` for this change. Run it once on the production database,
-- before the pull request is merged. If it is not run yet, only sharing fails: the share window
-- shows an error and no chat is readable by others.
--
-- Idempotent: safe to run twice. It reads and changes no existing row.

CREATE TABLE IF NOT EXISTS "chat_share" (
  "chatId" text PRIMARY KEY NOT NULL
    CONSTRAINT "chat_share_chatId_chat_id_fk" REFERENCES "chat" ("id") ON DELETE CASCADE,
  "token" text NOT NULL CONSTRAINT "chat_share_token_unique" UNIQUE,
  "sharedAt" timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL
);
