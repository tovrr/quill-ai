import { db } from "@/db";
import {
  artifactVersions,
  autopilotRuns,
  autopilotWorkflows,
  chats,
  githubConnections,
  githubRepoSelections,
  googleConnections,
  googleWorkspaceSnapshots,
  mcpServerTools,
  mcpServers,
  messageFiles,
  messages,
  toolApprovalUses,
  modelUsageEvents,
  rateLimitCounters,
  userApiKeys,
  userEntitlements,
  userSkills,
  users,
  verifications,
} from "@/db/schema";
import { createHash } from "node:crypto";
import { sanitizeStoredMessage } from "@/lib/ai/assistant-message-utils";
import { eq, desc, and, gte, count, inArray, isNotNull, like, lt, lte, ne, notLike, or, sql } from "drizzle-orm";
import { computeNextRunAt } from "@/lib/extensions/autopilot";
import { decryptSecret, encryptSecret, readStoredSecret } from "@/lib/auth/secret-box";
import { isApprovalTurnMarker } from "@/lib/chat/approval-turn";
import { readCounterQuery } from "@/lib/observability/rate-limit-postgres";
import {
  GENERATED_IMAGE_ID_PREFIX,
  MAX_GENERATED_IMAGE_BYTES,
  generatedImageCaption,
  generatedImageMarkdown,
  maxStoredImageBytes,
  newGeneratedImageRowId,
} from "@/lib/chat/generated-images";
import type { UnsavedReason } from "@/lib/chat/saved-files";

const MAX_DB_FILE_BYTES = Number(process.env.MAX_DB_FILE_BYTES ?? "5242880");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseDataUrl(url: string): { mediaType: string; base64: string } | null {
  const comma = url.indexOf(",");
  if (!/^data:/i.test(url) || comma === -1) return null;
  const header = url.slice(5, comma);
  const payload = url.slice(comma + 1);
  try {
    const bytes = /;\s*base64$/i.test(header) ? Buffer.from(payload, "base64") : Buffer.from(decodeURIComponent(payload));
    return { mediaType: header.split(";")[0].trim() || "application/octet-stream", base64: bytes.toString("base64") };
  } catch {
    return null;
  }
}

function extractTextFromParts(parts: unknown[]): string {
  return parts
    .map((part) => {
      if (!isRecord(part) || part.type !== "text") return "";
      return typeof part.text === "string" ? part.text : "";
    })
    .join("\n")
    .trim();
}

/** Whose files these are, and how many bytes of them the account can keep. */
export type FileOwner = { userId: string; maxBytes: number };

/**
 * Moves the files of a message to `message_file`: all of them, or none when they do not fit. A file
 * that is not saved keeps its name in the message, with an empty address: its bytes never stay there.
 */
async function persistDurableFileParts(
  chatId: string,
  rawParts: unknown[] | undefined,
  owner: FileOwner | undefined,
): Promise<{ parts: unknown[] | null; unsaved: UnsavedReason | null }> {
  if (!Array.isArray(rawParts) || rawParts.length === 0) return { parts: null, unsaved: null };

  const files: NewFile[] = [];
  let unsaved: UnsavedReason | null = null;
  const parts = rawParts.map((rawPart) => {
    if (!isRecord(rawPart) || (rawPart.type !== "file" && rawPart.type !== "image")) return { part: rawPart };
    const key = typeof rawPart.url === "string" ? "url" : "image";
    const url = rawPart[key];
    // Other addresses (saved files, files of a provider) are kept as they are.
    if (typeof url !== "string" || !/^\s*data:/i.test(url)) return { part: rawPart };

    const parsed = parseDataUrl(url.trim());
    const byteSize = parsed ? Buffer.byteLength(parsed.base64, "base64") : 0;
    if (!parsed || !owner || byteSize > MAX_DB_FILE_BYTES) {
      unsaved = "all";
      return { part: { ...rawPart, [key]: "" } };
    }
    const file: NewFile = {
      id: crypto.randomUUID(),
      mediaType: typeof rawPart.mediaType === "string" ? rawPart.mediaType : parsed.mediaType,
      filename: typeof rawPart.filename === "string" ? rawPart.filename : null,
      byteSize,
      dataBase64: parsed.base64,
    };
    files.push(file);
    return { part: rawPart, key, file };
  });

  if (files.length > 0) await reuseSavedCopies(chatId, files);
  const added = files.filter((file) => !file.isSaved);
  const refused = owner && added.length > 0 ? await insertFiles(chatId, added, owner) : null;
  return {
    parts: parts.map(({ part, key, file }) =>
      file
        ? { ...(part as Record<string, unknown>), [key]: refused && !file.isSaved ? "" : `/api/files/${file.id}` }
        : part,
    ),
    unsaved: refused ?? unsaved,
  };
}

type NewFile = Pick<typeof messageFiles.$inferSelect, "id" | "mediaType" | "filename" | "byteSize" | "dataBase64"> & { isSaved?: boolean };

/** "Regenerate" sends the files of a message again: a file already saved in this conversation is not saved twice. */
async function reuseSavedCopies(chatId: string, files: NewFile[]): Promise<void> {
  const rows = await db
    .select({
      id: messageFiles.id,
      mediaType: messageFiles.mediaType,
      filename: messageFiles.filename,
      byteSize: messageFiles.byteSize,
      hash: sql<string>`md5(${messageFiles.dataBase64})`,
    })
    .from(messageFiles)
    .where(and(eq(messageFiles.chatId, chatId), inArray(messageFiles.byteSize, files.map((file) => file.byteSize))));
  const keyOf = (file: Omit<NewFile, "dataBase64">, hash: string) => JSON.stringify([file.mediaType, file.filename, file.byteSize, hash]);
  const saved = new Map(rows.map((row) => [keyOf(row, row.hash), row.id]));
  for (const file of files) {
    const id = saved.get(keyOf(file, createHash("md5").update(file.dataBase64).digest("hex")));
    if (id) Object.assign(file, { id, isSaved: true });
  }
}

/**
 * Null once saved. The sizes are read under a lock: two requests of an account cannot both take its
 * last room. The limit of all accounts can be passed by the files of a few requests at once.
 */
async function insertFiles(chatId: string, files: NewFile[], owner: FileOwner): Promise<UnsavedReason | null> {
  const added = files.reduce((total, file) => total + file.byteSize, 0);
  const kept = sql`(
    SELECT COALESCE(SUM(f."byteSize"), 0) FROM "message_file" AS f JOIN "chat" AS c ON c."id" = f."chatId"
    WHERE c."userId" = ${owner.userId} AND f."id" NOT LIKE ${`${GENERATED_IMAGE_ID_PREFIX}%`}
  )`;
  const rows = files.map(
    (file) =>
      sql`(${file.id}::text, ${chatId}::text, ${file.mediaType}::text, ${file.filename}::text, ${file.byteSize}::int, ${file.dataBase64}::text)`,
  );
  const [, inserted, size] = await db.batch([
    db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`saved-files:${owner.userId}`}, 0))`),
    // base64 is a third larger than the file.
    db.execute(sql`INSERT INTO "message_file" ("id", "chatId", "mediaType", "filename", "byteSize", "dataBase64")
      SELECT * FROM (VALUES ${sql.join(rows, sql`, `)}) AS added
      WHERE ${kept} + ${added}::bigint <= ${owner.maxBytes}::bigint
        AND ((SELECT COALESCE(SUM("byteSize"), 0) FROM "message_file") + ${added}::bigint) * 4 / 3 <= ${maxStoredImageBytes()}::bigint
      RETURNING "id"`),
    db.execute(sql`SELECT ${kept} AS "bytes"`),
  ]);
  if (inserted.rows.length > 0) return null;
  return Number(size.rows[0]?.bytes ?? 0) + added > owner.maxBytes ? "account" : "all";
}

/** The account's e-mail address, or null while it is not confirmed. */
export async function getConfirmedEmailByUserId(userId: string): Promise<string | null> {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { email: true, emailVerified: true } });
  return user?.emailVerified === true ? user.email : null;
}

export async function getChatsByUserId(userId: string) {
  return db.query.chats.findMany({
    where: eq(chats.userId, userId),
    orderBy: [desc(chats.updatedAt)],
  });
}

export async function getChatById(chatId: string) {
  return db.query.chats.findFirst({
    where: eq(chats.id, chatId),
  });
}

export async function createChat(userId: string, title: string, id?: string) {
  const [chat] = await db
    .insert(chats)
    .values({ userId, title, ...(id ? { id } : {}) })
    .returning();
  return chat;
}

export async function updateChatTitle(chatId: string, title: string) {
  await db.update(chats).set({ title, updatedAt: new Date() }).where(eq(chats.id, chatId));
}

export async function getMessagesByChatId(chatId: string) {
  const rows = await db.query.messages.findMany({
    where: eq(messages.chatId, chatId),
    orderBy: [messages.createdAt],
  });

  // An answer to a tool approval request is saved only so it counts toward the daily quota.
  return rows
    .filter((row) => !(row.role === "user" && isApprovalTurnMarker(row.partsJson)))
    .map((row) => ({
      ...row,
      partsJson: row.partsJson && typeof row.partsJson === "string" ? JSON.parse(row.partsJson) : row.partsJson,
    }));
}

/** Saving an answer and moving the link of its chat wait for each other, so each sees the other's date. */
export function chatDatesLock(chatId: string) {
  return db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`chat-dates:${chatId}`}, 0))`);
}

/**
 * The date of an answer: now, or just before the user's next message when one was sent while the
 * answer was still running (it goes on after Stop), so that it stays under its own question.
 * It is never moved to or before the date of the chat's link (`sharedAt`). Runs after chatDatesLock.
 */
export function answerDate(chatId: string, questionId: string) {
  // clock_timestamp(): CURRENT_TIMESTAMP is the start of the transaction, before the lock.
  return sql`COALESCE((
    SELECT moved."date"
    FROM (
      SELECT MIN(later."createdAt") - INTERVAL '1 microsecond' AS "date"
      FROM "message" AS later
      WHERE later."chatId" = ${chatId} AND later."role" = 'user'
        AND later."createdAt" > (SELECT question."createdAt" FROM "message" AS question WHERE question."id" = ${questionId})
    ) AS moved
    WHERE NOT EXISTS (
      SELECT 1 FROM "chat_share" AS link WHERE link."chatId" = ${chatId} AND link."sharedAt" >= moved."date"
    )
  ), clock_timestamp())`;
}

export async function saveMessage({
  id,
  chatId,
  role,
  content,
  parts,
  answerTo,
  fileOwner,
  note,
}: {
  /** Only for ids made by the server, never one sent by a client. */
  id?: string;
  chatId: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  parts?: unknown[];
  /** For an answer: the id of the message it answers. */
  answerTo?: string;
  /** Without it, files in `parts` are not saved. */
  fileOwner?: FileOwner;
  /** A text for the user, kept after the message as a part of its own. */
  note?: string | null;
}) {
  if (note) {
    parts = [...(parts ?? [{ type: "text", text: content }]), { type: "text", text: note }];
    content = `${content}\n\n${note}`;
  }
  const { parts: durableParts, unsaved } = await persistDurableFileParts(chatId, parts, fileOwner);
  const normalized = sanitizeStoredMessage({
    role,
    content,
    parts: durableParts,
  });

  if (normalized.usedFallback) {
    console.warn("[db-helpers] normalized non-renderable assistant message before persistence", {
      chatId,
      originalPartTypes: normalized.originalPartTypes,
    });
  }

  const partsJsonString = normalized.parts ? JSON.stringify(normalized.parts) : null;

  const insert = db
    .insert(messages)
    .values({
      ...(id ? { id } : {}),
      chatId,
      role,
      content: normalized.content,
      partsJson: partsJsonString,
      ...(answerTo ? { createdAt: answerDate(chatId, answerTo) } : {}),
    })
    .returning();
  const [msg] = answerTo ? (await db.batch([chatDatesLock(chatId), insert]))[1] : await insert;

  return {
    ...msg,
    partsJson: msg.partsJson && typeof msg.partsJson === "string" ? JSON.parse(msg.partsJson) : msg.partsJson,
    /** Set when files of this message were not saved. */
    unsavedFiles: unsaved,
  };
}

export async function deleteChat(chatId: string) {
  await db.delete(chats).where(eq(chats.id, chatId));
}

export async function deleteChatByUserId(chatId: string, userId: string) {
  const deleted = await db
    .delete(chats)
    .where(and(eq(chats.id, chatId), eq(chats.userId, userId)))
    .returning({ id: chats.id });

  return deleted.length > 0;
}

/**
 * Records the user's answers to tool approval requests, once their signatures are checked
 * (verifyApprovalAnswers). Each approval id can be answered once in a chat:
 * returns the ids that were already answered (empty when every answer is new).
 */
export async function spendToolApprovals(input: {
  userId: string;
  chatId: string;
  answers: Array<{ approvalId: string; approved: boolean }>;
}): Promise<string[]> {
  if (input.answers.length === 0) return [];
  const inserted = await db
    .insert(toolApprovalUses)
    .values(
      input.answers.map((answer) => ({
        approvalId: answer.approvalId,
        userId: input.userId,
        chatId: input.chatId,
        approved: answer.approved,
      })),
    )
    .onConflictDoNothing({
      target: [toolApprovalUses.userId, toolApprovalUses.chatId, toolApprovalUses.approvalId],
    })
    .returning({ approvalId: toolApprovalUses.approvalId });
  const fresh = new Set(inserted.map((row) => row.approvalId));
  return input.answers.map((answer) => answer.approvalId).filter((id) => !fresh.has(id));
}

/** The latest images of a conversation, without their bytes. */
export async function listChatImages(chatId: string, mediaTypes: string[], limit: number) {
  return db
    .select({ id: messageFiles.id, filename: messageFiles.filename })
    .from(messageFiles)
    .where(and(eq(messageFiles.chatId, chatId), inArray(messageFiles.mediaType, mediaTypes)))
    .orderBy(desc(messageFiles.createdAt))
    .limit(limit);
}

/** Images and attached files of one conversation of the user, with their bytes. */
export async function getChatFiles(input: { userId: string; chatId: string; ids: string[] }) {
  return db
    .select({ id: messageFiles.id, mediaType: messageFiles.mediaType, dataBase64: messageFiles.dataBase64 })
    .from(messageFiles)
    .innerJoin(chats, eq(messageFiles.chatId, chats.id))
    .where(
      and(eq(chats.userId, input.userId), eq(messageFiles.chatId, input.chatId), inArray(messageFiles.id, input.ids)),
    );
}

/** Generated images kept in the user's conversations (attachments are not counted). */
export async function countSavedImages(userId: string): Promise<number> {
  const result = await db
    .select({ value: count() })
    .from(messageFiles)
    .innerJoin(chats, eq(messageFiles.chatId, chats.id))
    .where(and(eq(chats.userId, userId), like(messageFiles.id, `${GENERATED_IMAGE_ID_PREFIX}%`)));

  return result[0]?.value ?? 0;
}

/** Bytes that all files of all users take in the database: base64 is a third larger than the file. */
export async function getStoredFileBytes(): Promise<number> {
  const result = await db
    .select({ value: sql<string | null>`sum(${messageFiles.byteSize})` })
    .from(messageFiles);

  return Math.ceil((Number(result[0]?.value ?? 0) * 4) / 3);
}

/** Saves a generated image and the assistant message that shows it, both or neither. */
export async function saveGeneratedImage(input: {
  chatId: string;
  prompt: string;
  mediaType: string;
  base64: string;
}): Promise<{ url: string; text: string }> {
  const byteSize = Buffer.from(input.base64, "base64").length;
  if (byteSize > MAX_GENERATED_IMAGE_BYTES) throw new Error(`Generated image too large to save (${byteSize} bytes)`);

  const fileId = newGeneratedImageRowId();
  const url = `/api/files/${fileId}`;
  const text = generatedImageMarkdown(input.prompt, url);

  await db.batch([
    db.insert(messageFiles).values({
      id: fileId,
      chatId: input.chatId,
      mediaType: input.mediaType,
      filename: generatedImageCaption(input.prompt),
      byteSize,
      dataBase64: input.base64,
    }),
    db.insert(messages).values({
      chatId: input.chatId,
      role: "assistant",
      content: text,
      partsJson: JSON.stringify([{ type: "text", text }]),
    }),
  ]);

  return { url, text };
}

/** Chat messages of the day. Image requests are left out: they have their own daily limit. */
export async function countUserMessagesToday(userId: string) {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const result = await db
    .select({ value: count() })
    .from(messages)
    .innerJoin(chats, eq(messages.chatId, chats.id))
    .where(
      and(
        eq(chats.userId, userId),
        eq(messages.role, "user"),
        gte(messages.createdAt, startOfDay),
        notLike(messages.id, `${GENERATED_IMAGE_ID_PREFIX}%`),
      ),
    );

  return result[0]?.value ?? 0;
}

export async function getRecentModelUsage(limit = 200) {
  return db.query.modelUsageEvents.findMany({
    orderBy: [desc(modelUsageEvents.createdAt)],
    limit,
  });
}

/** The hourly purge waits one more day, which makes the 12 months of the Privacy page. */
const TRIAL_USED_DAYS = 364;

/** Keeps trialUsedKey (src/lib/auth/trial-used.ts) when this account has had the free trial. */
export function keepTrialUsedQuery(userId: string, key: string) {
  return db
    .insert(rateLimitCounters)
    .select(
      db
        .select({
          key: sql<string>`${key}::text`.as("key"),
          count: sql<number>`1`.as("count"),
          resetAt: sql<Date>`now() + ${TRIAL_USED_DAYS}::int * interval '1 day'`.as("resetAt"),
        })
        .from(userEntitlements)
        .where(and(eq(userEntitlements.userId, userId), isNotNull(userEntitlements.trialStartedAt))),
    )
    .onConflictDoUpdate({ target: rateLimitCounters.key, set: { resetAt: sql`excluded."resetAt"` } });
}

/**
 * Deletes the account. Its rows go with it, or lose their link to it (foreign keys in the schema).
 * keepTrialUsedQuery runs in the same transaction.
 */
export async function deleteUserById(userId: string, usedTrialKey: string) {
  await db.batch([keepTrialUsedQuery(userId, usedTrialKey), db.delete(users).where(eq(users.id, userId))]);
}

/** Throws when the database does not answer: no trial starts on a guess. */
export async function isTrialUsed(usedTrialKey: string): Promise<boolean> {
  return (await readCounterQuery(usedTrialKey)).length > 0;
}

export async function markEmailVerified(userId: string): Promise<void> {
  await db.update(users).set({ emailVerified: true, updatedAt: new Date() }).where(eq(users.id, userId));
}

/**
 * The email requests of this user. Better Auth keeps the user id as their value; the other rows of
 * the table (Google sign-in, one-time tokens of the Android app) hold something else. `keptId` is the
 * request being answered.
 */
export async function deleteVerificationsOfUser(userId: string, keptId?: string): Promise<void> {
  await db
    .delete(verifications)
    .where(and(eq(verifications.value, userId), keptId ? ne(verifications.id, keptId) : undefined));
}

/** Every agent key of this user (Settings), with the rules and the requests of its agent. What used them needs a new one. */
export async function deleteApiKeysOfUser(userId: string): Promise<void> {
  await db.delete(userApiKeys).where(eq(userApiKeys.userId, userId));
}

export async function getUserEntitlementByUserId(userId: string) {
  return db.query.userEntitlements.findFirst({
    where: eq(userEntitlements.userId, userId),
  });
}

export async function createUserEntitlement(input: {
  userId: string;
  plan: "free" | "trial" | "pro" | "team";
  status?: "active" | "expired" | "canceled" | "past_due";
  trialStartedAt?: Date;
  trialEndsAt?: Date;
  paidStartsAt?: Date;
  paidEndsAt?: Date;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  stripePriceId?: string | null;
  stripeInvoiceId?: string | null;
  webhookProcessedAt?: Date | null;
}) {
  const [row] = await db
    .insert(userEntitlements)
    .values({
      userId: input.userId,
      plan: input.plan,
      status: input.status ?? "active",
      trialStartedAt: input.trialStartedAt,
      trialEndsAt: input.trialEndsAt,
      paidStartsAt: input.paidStartsAt,
      paidEndsAt: input.paidEndsAt,
      stripeCustomerId: input.stripeCustomerId,
      stripeSubscriptionId: input.stripeSubscriptionId,
      stripePriceId: input.stripePriceId,
      stripeInvoiceId: input.stripeInvoiceId,
      webhookProcessedAt: input.webhookProcessedAt,
    })
    .returning();

  return row;
}

export async function updateUserEntitlement(
  userId: string,
  updates: Partial<{
    plan: "free" | "trial" | "pro" | "team";
    status: "active" | "expired" | "canceled" | "past_due";
    trialStartedAt: Date | null;
    trialEndsAt: Date | null;
    paidStartsAt: Date | null;
    paidEndsAt: Date | null;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
    stripePriceId: string | null;
    stripeInvoiceId: string | null;
    webhookProcessedAt: Date | null;
  }>,
) {
  const [row] = await db
    .update(userEntitlements)
    .set({ ...updates, updatedAt: new Date() })
    .where(eq(userEntitlements.userId, userId))
    .returning();

  return row;
}

export async function getAutopilotWorkflowsByUserId(userId: string) {
  return db.query.autopilotWorkflows.findMany({
    where: eq(autopilotWorkflows.userId, userId),
    orderBy: [desc(autopilotWorkflows.updatedAt)],
  });
}

export async function getAutopilotWorkflowById(workflowId: string) {
  return db.query.autopilotWorkflows.findFirst({
    where: eq(autopilotWorkflows.id, workflowId),
  });
}

type AutopilotWorkflowUpdates = Partial<{
  name: string;
  prompt: string;
  cronExpression: string;
  timezone: string;
  mode: "observe" | "active";
  policyHash: string;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
  lastRunStatus: "success" | "failed" | "refused" | null;
}>;

/** One writer at a time for the active workflows of an account, until the transaction ends. */
function lockActiveAutopilotWorkflows(userId: string) {
  return db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`autopilot:active:${userId}`}, 0))`);
}

/** Writes a workflow as active, if it already is or if its owner has fewer than `maxActive`. */
function activateWithinLimit(workflowId: string, userId: string, updates: AutopilotWorkflowUpdates, maxActive: number) {
  const activeCount = db.$count(
    autopilotWorkflows,
    and(eq(autopilotWorkflows.userId, userId), eq(autopilotWorkflows.status, "active")),
  );
  return db
    .update(autopilotWorkflows)
    .set({ ...updates, status: "active", updatedAt: new Date() })
    .where(
      and(
        eq(autopilotWorkflows.id, workflowId),
        eq(autopilotWorkflows.userId, userId),
        or(eq(autopilotWorkflows.status, "active"), lt(activeCount, maxActive)),
      ),
    )
    .returning();
}

/** Null when the owner already has `maxActive` active workflows: nothing is created. */
export async function createAutopilotWorkflow(
  input: {
    userId: string;
    name: string;
    prompt: string;
    cronExpression: string;
    timezone: string;
    /** "observe" (dry run) for a new workflow, until its owner activates it. */
    mode: "observe" | "active";
    /** The tool-policy hash the owner approves by creating the workflow. */
    policyHash: string;
  },
  maxActive: number,
) {
  const id = crypto.randomUUID();
  const nextRunAt = computeNextRunAt(input.cronExpression, input.timezone);
  // One transaction: the row goes in paused, becomes active within the limit, and goes away otherwise.
  const [, , [row]] = await db.batch([
    lockActiveAutopilotWorkflows(input.userId),
    db.insert(autopilotWorkflows).values({
      id,
      userId: input.userId,
      name: input.name,
      prompt: input.prompt,
      cronExpression: input.cronExpression,
      timezone: input.timezone,
      status: "paused",
      mode: input.mode,
      policyHash: input.policyHash,
      nextRunAt,
    }),
    activateWithinLimit(id, input.userId, {}, maxActive),
    db.delete(autopilotWorkflows).where(and(eq(autopilotWorkflows.id, id), eq(autopilotWorkflows.status, "paused"))),
  ]);

  return row ?? null;
}

/** Sets the workflow active, with the other updates. Null when the limit refuses it, or when there is no such workflow. */
export async function activateAutopilotWorkflowByUserId(
  workflowId: string,
  userId: string,
  updates: AutopilotWorkflowUpdates,
  maxActive: number,
) {
  const [, [row]] = await db.batch([
    lockActiveAutopilotWorkflows(userId),
    activateWithinLimit(workflowId, userId, updates, maxActive),
  ]);

  return row ?? null;
}

/** Does not check the limit on active workflows: to set one active, use activateAutopilotWorkflowByUserId. */
export async function updateAutopilotWorkflowByUserId(
  workflowId: string,
  userId: string,
  updates: AutopilotWorkflowUpdates & { status?: "paused" },
) {
  const [row] = await db
    .update(autopilotWorkflows)
    .set({ ...updates, updatedAt: new Date() })
    .where(and(eq(autopilotWorkflows.id, workflowId), eq(autopilotWorkflows.userId, userId)))
    .returning();

  return row ?? null;
}

/**
 * Moves a due workflow to its next date, in one statement: of two cron passes at the same moment,
 * only one gets the row. Null when there is nothing to claim any more: another pass took it, or
 * its owner paused, rescheduled or deleted it since it was read.
 */
export async function claimDueAutopilotWorkflow(workflowId: string, userId: string, now: Date, nextRunAt: Date | null) {
  const [row] = await db
    .update(autopilotWorkflows)
    .set({ nextRunAt, updatedAt: new Date() })
    .where(
      and(
        eq(autopilotWorkflows.id, workflowId),
        eq(autopilotWorkflows.userId, userId),
        eq(autopilotWorkflows.status, "active"),
        lte(autopilotWorkflows.nextRunAt, now),
      ),
    )
    .returning({ id: autopilotWorkflows.id });

  return row ?? null;
}

/**
 * Gives a claimed date back, so that the workflow is due again at the next pass. Only while the
 * claim still stands: a schedule its owner changed since is left alone.
 */
export async function unclaimAutopilotWorkflow(workflowId: string, userId: string, claimed: Date, dueAt: Date) {
  await db
    .update(autopilotWorkflows)
    .set({ nextRunAt: dueAt, updatedAt: new Date() })
    .where(
      and(
        eq(autopilotWorkflows.id, workflowId),
        eq(autopilotWorkflows.userId, userId),
        eq(autopilotWorkflows.nextRunAt, claimed),
      ),
    );
}

export async function deleteAutopilotWorkflowByUserId(workflowId: string, userId: string) {
  const rows = await db
    .delete(autopilotWorkflows)
    .where(and(eq(autopilotWorkflows.id, workflowId), eq(autopilotWorkflows.userId, userId)))
    .returning({ id: autopilotWorkflows.id });

  return rows.length > 0;
}

export async function getRecentAutopilotRunsByUserId(userId: string, limit = 20) {
  return db.query.autopilotRuns.findMany({
    where: eq(autopilotRuns.userId, userId),
    orderBy: [desc(autopilotRuns.startedAt)],
    limit,
  });
}

export async function createAutopilotRun(input: {
  workflowId: string;
  userId: string;
  status: "success" | "failed" | "refused";
  mode?: "observe" | "active";
  reasonCode?: string;
  toolCalls?: { toolName: string; input: unknown }[];
  summary?: string;
  errorMessage?: string;
}) {
  const [row] = await db
    .insert(autopilotRuns)
    .values({
      workflowId: input.workflowId,
      userId: input.userId,
      status: input.status,
      mode: input.mode ?? "active",
      reasonCode: input.reasonCode,
      toolCalls: input.toolCalls,
      summary: input.summary,
      errorMessage: input.errorMessage,
      completedAt: new Date(),
    })
    .returning();

  return row;
}

// ─── Artifact version history ────────────────────────────────────────────────

export async function getArtifactVersionsByUserId(userId: string, limit = 50) {
  return db.query.artifactVersions.findMany({
    where: eq(artifactVersions.userId, userId),
    orderBy: [desc(artifactVersions.createdAt)],
    limit,
  });
}

export async function getArtifactVersionById(versionId: string) {
  return db.query.artifactVersions.findFirst({
    where: eq(artifactVersions.id, versionId),
  });
}

export async function createArtifactVersion(input: {
  userId: string;
  chatId?: string;
  title: string;
  artifactType: "page" | "react-app" | "nextjs-bundle" | "document";
  payload: unknown;
}) {
  const [row] = await db
    .insert(artifactVersions)
    .values({
      userId: input.userId,
      chatId: input.chatId ?? null,
      title: input.title,
      artifactType: input.artifactType,
      payload: input.payload as Record<string, unknown>,
    })
    .returning();

  return row;
}

export async function deleteArtifactVersionByUserId(versionId: string, userId: string) {
  const rows = await db
    .delete(artifactVersions)
    .where(and(eq(artifactVersions.id, versionId), eq(artifactVersions.userId, userId)))
    .returning({ id: artifactVersions.id });

  return rows.length > 0;
}

// ─── MCP server catalog ──────────────────────────────────────────────────────

export async function getMcpServersByUserId(userId: string) {
  return db.query.mcpServers.findMany({
    where: eq(mcpServers.userId, userId),
    orderBy: [desc(mcpServers.updatedAt)],
  });
}

export async function getMcpServerById(serverId: string) {
  return db.query.mcpServers.findFirst({
    where: eq(mcpServers.id, serverId),
  });
}

export async function createMcpServer(input: {
  userId: string;
  name: string;
  url: string;
  description?: string;
  authType: "none" | "bearer" | "basic";
  authToken?: string;
  oauthProvider?: string;
  oauthAuthorizeUrl?: string;
  oauthTokenUrl?: string;
  oauthClientId?: string;
  oauthClientSecretEnc?: string;
  oauthScopes?: string;
  oauthRedirectUri?: string;
}) {
  const [row] = await db
    .insert(mcpServers)
    .values({
      userId: input.userId,
      name: input.name,
      url: input.url,
      description: input.description,
      authType: input.authType,
      authToken: input.authToken,
      oauthProvider: input.oauthProvider,
      oauthAuthorizeUrl: input.oauthAuthorizeUrl,
      oauthTokenUrl: input.oauthTokenUrl,
      oauthClientId: input.oauthClientId,
      oauthClientSecretEnc: input.oauthClientSecretEnc,
      oauthScopes: input.oauthScopes,
      oauthRedirectUri: input.oauthRedirectUri,
    })
    .returning();

  return row;
}

export async function updateMcpServerByUserId(
  serverId: string,
  userId: string,
  updates: Partial<{
    name: string;
    url: string;
    description: string;
    authType: "none" | "bearer" | "basic";
    authToken: string | null;
    oauthProvider: string | null;
    oauthAuthorizeUrl: string | null;
    oauthTokenUrl: string | null;
    oauthClientId: string | null;
    oauthClientSecretEnc: string | null;
    oauthScopes: string | null;
    oauthRedirectUri: string | null;
    oauthAccessTokenEnc: string | null;
    oauthRefreshTokenEnc: string | null;
    oauthAccessTokenExpiresAt: Date | null;
    oauthState: string | null;
    oauthConnectedAt: Date | null;
    status: "connected" | "error" | "disconnected";
    toolCount: number;
    lastConnectedAt: Date | null;
  }>,
) {
  const [row] = await db
    .update(mcpServers)
    .set({ ...updates, updatedAt: new Date() })
    .where(and(eq(mcpServers.id, serverId), eq(mcpServers.userId, userId)))
    .returning();

  return row ?? null;
}

export async function deleteMcpServerByUserId(serverId: string, userId: string) {
  const rows = await db
    .delete(mcpServers)
    .where(and(eq(mcpServers.id, serverId), eq(mcpServers.userId, userId)))
    .returning({ id: mcpServers.id });

  return rows.length > 0;
}

export async function getMcpToolsByServerId(serverId: string) {
  return db.query.mcpServerTools.findMany({
    where: eq(mcpServerTools.serverId, serverId),
    orderBy: [mcpServerTools.toolName],
  });
}

export async function replaceMcpToolsForServer(
  serverId: string,
  userId: string,
  tools: { toolName: string; toolDescription?: string; inputSchema?: unknown }[],
) {
  await db.delete(mcpServerTools).where(eq(mcpServerTools.serverId, serverId));
  if (tools.length === 0) return [];
  const rows = await db
    .insert(mcpServerTools)
    .values(
      tools.map((t) => ({
        serverId,
        userId,
        toolName: t.toolName,
        toolDescription: t.toolDescription,
        inputSchema: t.inputSchema as Record<string, unknown> | null,
      })),
    )
    .returning();
  return rows;
}

// ─── Google Workspace connection ─────────────────────────────────────────────

async function getStoredGoogleConnection(userId: string) {
  return db.query.googleConnections.findFirst({
    where: eq(googleConnections.userId, userId),
  });
}

/** The connection with usable tokens. One that can no longer be read counts as no connection: the user connects again. */
export async function getGoogleConnectionByUserId(userId: string) {
  const row = await getStoredGoogleConnection(userId);
  if (!row) return undefined;
  try {
    return {
      ...row,
      accessToken: readStoredSecret(row.accessToken),
      refreshToken: row.refreshToken ? readStoredSecret(row.refreshToken) : row.refreshToken,
    };
  } catch {
    console.warn(JSON.stringify({ event: "google_connection_unreadable" }));
    return undefined;
  }
}

export async function upsertGoogleConnection(input: {
  userId: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: Date;
  email?: string;
  displayName?: string;
  scopes?: string;
}) {
  const existing = await getStoredGoogleConnection(input.userId);
  if (existing) {
    const [row] = await db
      .update(googleConnections)
      .set({
        accessToken: input.accessToken,
        refreshToken: input.refreshToken ?? existing.refreshToken,
        expiresAt: input.expiresAt ?? existing.expiresAt,
        email: input.email ?? existing.email,
        displayName: input.displayName ?? existing.displayName,
        scopes: input.scopes ?? existing.scopes,
        updatedAt: new Date(),
      })
      .where(eq(googleConnections.userId, input.userId))
      .returning();
    return row;
  }
  const [row] = await db
    .insert(googleConnections)
    .values({
      userId: input.userId,
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      expiresAt: input.expiresAt,
      email: input.email,
      displayName: input.displayName,
      scopes: input.scopes,
    })
    .returning();
  return row;
}

export async function deleteGoogleConnectionByUserId(userId: string) {
  await db.delete(googleConnections).where(eq(googleConnections.userId, userId));
}

// ─── GitHub connection (Track C.3 -- safe skeleton) ──────────────────────────
//
// Mirrors the googleConnections helpers above, but encrypts the stored
// access token (see secret-box.ts) since GitHub App installation tokens
// are worth protecting at rest -- matches the pattern already used for
// MCP OAuth tokens in mcp-oauth.ts, not the plain-text Google columns.

export async function getGithubConnectionByUserId(userId: string) {
  const row = await db.query.githubConnections.findFirst({
    where: eq(githubConnections.userId, userId),
  });
  if (!row) return null;
  return {
    ...row,
    accessToken: row.accessTokenEnc ? decryptSecret(row.accessTokenEnc) : null,
  };
}

/** The saved connection without its token, for code that never calls GitHub with it. */
export async function getGithubConnectionInfoByUserId(userId: string) {
  return db.query.githubConnections.findFirst({
    columns: {
      installationId: true,
      accountLogin: true,
      accountType: true,
      accessTokenExpiresAt: true,
      createdAt: true,
    },
    where: eq(githubConnections.userId, userId),
  });
}

export async function upsertGithubConnection(input: {
  userId: string;
  installationId: string;
  accountLogin: string;
  accountType: "User" | "Organization";
  accessToken?: string;
  accessTokenExpiresAt?: Date;
}) {
  const accessTokenEnc = input.accessToken ? encryptSecret(input.accessToken) : undefined;
  const existing = await db.query.githubConnections.findFirst({
    where: eq(githubConnections.userId, input.userId),
  });

  if (existing) {
    const [row] = await db
      .update(githubConnections)
      .set({
        installationId: input.installationId,
        accountLogin: input.accountLogin,
        accountType: input.accountType,
        accessTokenEnc: accessTokenEnc ?? existing.accessTokenEnc,
        accessTokenExpiresAt: input.accessTokenExpiresAt ?? existing.accessTokenExpiresAt,
        updatedAt: new Date(),
      })
      .where(eq(githubConnections.userId, input.userId))
      .returning();
    return row;
  }

  const [row] = await db
    .insert(githubConnections)
    .values({
      userId: input.userId,
      installationId: input.installationId,
      accountLogin: input.accountLogin,
      accountType: input.accountType,
      accessTokenEnc,
      accessTokenExpiresAt: input.accessTokenExpiresAt,
    })
    .returning();
  return row;
}

export async function deleteGithubConnectionByUserId(userId: string) {
  await db.delete(githubConnections).where(eq(githubConnections.userId, userId));
}

export async function getGithubRepoSelectionsByUserId(userId: string) {
  return db.query.githubRepoSelections.findMany({
    where: eq(githubRepoSelections.userId, userId),
    orderBy: [desc(githubRepoSelections.createdAt)],
  });
}

export async function addGithubRepoSelection(input: {
  userId: string;
  repoId: string;
  repoFullName: string;
  defaultBranch?: string;
}) {
  const [row] = await db
    .insert(githubRepoSelections)
    .values(input)
    .onConflictDoUpdate({
      target: [githubRepoSelections.userId, githubRepoSelections.repoId],
      set: {
        repoFullName: input.repoFullName,
        defaultBranch: input.defaultBranch,
      },
    })
    .returning();
  return row;
}

export async function removeGithubRepoSelection(userId: string, repoId: string) {
  await db
    .delete(githubRepoSelections)
    .where(and(eq(githubRepoSelections.userId, userId), eq(githubRepoSelections.repoId, repoId)));
}

export async function createGoogleWorkspaceSnapshot(input: {
  userId: string;
  resourceType: "drive-file" | "google-doc";
  operation: "create" | "update" | "rename" | "move" | "delete";
  resourceId?: string;
  beforePayload?: unknown;
  afterPayload?: unknown;
}) {
  const [row] = await db
    .insert(googleWorkspaceSnapshots)
    .values({
      userId: input.userId,
      resourceType: input.resourceType,
      operation: input.operation,
      resourceId: input.resourceId,
      beforePayload: input.beforePayload as Record<string, unknown> | null,
      afterPayload: input.afterPayload as Record<string, unknown> | null,
    })
    .returning();

  return row;
}

export async function getGoogleWorkspaceSnapshotById(snapshotId: string) {
  return db.query.googleWorkspaceSnapshots.findFirst({
    where: eq(googleWorkspaceSnapshots.id, snapshotId),
  });
}

export async function getGoogleWorkspaceSnapshotsByUserId(userId: string, limit = 30) {
  return db.query.googleWorkspaceSnapshots.findMany({
    where: eq(googleWorkspaceSnapshots.userId, userId),
    orderBy: [desc(googleWorkspaceSnapshots.createdAt)],
    limit,
  });
}

// ─── Skills helpers ───────────────────────────────────────────────────────────

export async function getUserSkills(userId: string) {
  return db.query.userSkills.findMany({
    where: eq(userSkills.userId, userId),
    orderBy: [desc(userSkills.installedAt)],
  });
}

export async function getUserSkillById(userId: string, skillId: string) {
  return db.query.userSkills.findFirst({
    where: and(eq(userSkills.userId, userId), eq(userSkills.skillId, skillId)),
  });
}

export async function installUserSkill(userId: string, skillId: string, config?: unknown) {
  const [row] = await db
    .insert(userSkills)
    .values({
      userId,
      skillId,
      enabled: true,
      config: (config ?? null) as Record<string, unknown> | null,
    })
    .onConflictDoUpdate({
      target: [userSkills.userId, userSkills.skillId],
      set: {
        enabled: true,
        config: (config ?? null) as Record<string, unknown> | null,
        updatedAt: sql`CURRENT_TIMESTAMP`,
      },
    })
    .returning();
  return row;
}

export async function uninstallUserSkill(userId: string, skillId: string) {
  await db.delete(userSkills).where(and(eq(userSkills.userId, userId), eq(userSkills.skillId, skillId)));
}

export async function updateUserSkillConfig(userId: string, skillId: string, config: unknown) {
  const [row] = await db
    .update(userSkills)
    .set({ config: config as Record<string, unknown>, updatedAt: sql`CURRENT_TIMESTAMP` })
    .where(and(eq(userSkills.userId, userId), eq(userSkills.skillId, skillId)))
    .returning();
  return row;
}
