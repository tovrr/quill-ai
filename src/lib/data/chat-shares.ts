import crypto from "crypto";
import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { chatShares, chats, messages } from "@/db/schema";
import { APPROVAL_TURN_CONTENT, isApprovalTurnMarker } from "@/lib/chat/approval-turn";
import { chatDatesLock } from "@/lib/data/db-helpers";
import { toSharedMessage, toSharedTitle, type SharedMessage } from "@/lib/chat/shared-message";

/** 256 random bits: the token is the only key of a shared chat, and never the chat's own id. */
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const VISIBLE_ROLES: Array<"user" | "assistant"> = ["user", "assistant"];

export type ChatShare = {
  token: string;
  /** Messages were added since the link was made: readers do not see them. */
  hasNewMessages: boolean;
};

export type SharedChat = {
  title: string;
  createdAt: Date | null;
  messages: SharedMessage[];
};

/** The caller checks that the user owns the chat. */
export async function getChatShare(chatId: string): Promise<ChatShare | null> {
  const [share] = await db
    .select({ token: chatShares.token })
    .from(chatShares)
    .where(eq(chatShares.chatId, chatId))
    .limit(1);
  if (!share) return null;

  // Compared in the database: a JavaScript date would lose the microseconds.
  const newer = await db
    .select({ partsJson: messages.partsJson, role: messages.role })
    .from(messages)
    .innerJoin(chatShares, eq(chatShares.chatId, messages.chatId))
    .where(
      and(
        eq(messages.chatId, chatId),
        inArray(messages.role, VISIBLE_ROLES),
        gt(messages.createdAt, chatShares.sharedAt),
      ),
    );

  return { token: share.token, hasNewMessages: newer.some((row) => !isApprovalTurn(row)) };
}

/**
 * Makes the link, or moves an existing one, up to the last of the messages its owner has on screen
 * (`messageIds`). Null when a saved message of that range is not one of them: nothing is changed.
 * The caller checks that the user owns the chat.
 */
export async function shareChat(chatId: string, messageIds: string[]): Promise<ChatShare | null> {
  const token = crypto.randomBytes(TOKEN_BYTES).toString("base64url");
  const shown = sql`(SELECT jsonb_array_elements_text(${JSON.stringify(messageIds)}::jsonb))`;
  // An answer to an approval request is saved as a marker, which the owner is never sent.
  const move = db.execute<{ token: string }>(sql`
    INSERT INTO "chat_share" ("chatId", "token", "sharedAt")
    SELECT ${chatId}::text, ${token}::text, shown."last"
    FROM (
      SELECT MAX("createdAt") AS "last" FROM "message"
      WHERE "chatId" = ${chatId} AND "role" IN ('user', 'assistant') AND "id" IN ${shown}
    ) AS shown
    WHERE shown."last" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "message" AS other
      WHERE other."chatId" = ${chatId} AND other."role" IN ('user', 'assistant')
        AND other."createdAt" <= shown."last" AND other."id" NOT IN ${shown}
        AND NOT (other."role" = 'user' AND other."content" = ${APPROVAL_TURN_CONTENT})
    )
    ON CONFLICT ("chatId") DO UPDATE SET "sharedAt" = EXCLUDED."sharedAt"
    RETURNING "token"
  `);
  const [, moved] = await db.batch([chatDatesLock(chatId), move]);
  return moved.rows.length > 0 ? getChatShare(chatId) : null;
}

/** The caller checks that the user owns the chat. */
export async function unshareChat(chatId: string): Promise<void> {
  await db.delete(chatShares).where(eq(chatShares.chatId, chatId));
}

/** What anyone with the link can read: no owner, no ids, no files, nothing after `sharedAt`. */
export async function getSharedChat(token: string): Promise<SharedChat | null> {
  if (!TOKEN_PATTERN.test(token)) return null;

  const [chat] = await db
    .select({ id: chats.id, title: chats.title, createdAt: chats.createdAt })
    .from(chatShares)
    .innerJoin(chats, eq(chats.id, chatShares.chatId))
    .where(eq(chatShares.token, token))
    .limit(1);
  if (!chat) return null;

  // Joined on the token again: a link turned off between the two reads shows nothing.
  const rows = await db
    .select({ role: messages.role, content: messages.content, partsJson: messages.partsJson })
    .from(messages)
    .innerJoin(chatShares, eq(chatShares.chatId, messages.chatId))
    .where(
      and(
        eq(chatShares.token, token),
        inArray(messages.role, VISIBLE_ROLES),
        lte(messages.createdAt, chatShares.sharedAt),
      ),
    )
    .orderBy(asc(messages.createdAt));

  return {
    title: toSharedTitle(chat.title),
    createdAt: chat.createdAt,
    messages: rows
      .filter((row) => !isApprovalTurn(row))
      .map((row) => toSharedMessage(row.role === "user" ? "user" : "assistant", row.content, row.partsJson)),
  };
}

/** An answer to a tool approval request is not a message the user wrote. */
function isApprovalTurn(row: { role: string; partsJson: unknown }): boolean {
  return row.role === "user" && isApprovalTurnMarker(row.partsJson);
}
