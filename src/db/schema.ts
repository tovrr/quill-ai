import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  varchar,
  timestamp,
  boolean,
  index,
  integer,
  doublePrecision,
  jsonb,
  unique,
  customType,
  primaryKey,
} from "drizzle-orm/pg-core";

// ─── Better Auth tables ──────────────────────────────────────────────────────

export const users = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name"),
  email: varchar("email").notNull().unique(),
  emailVerified: boolean("emailVerified").default(false),
  image: text("image"),
  createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
});

export const sessions = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: varchar("token").notNull().unique(),
    expiresAt: timestamp("expiresAt", { mode: "date" }).notNull(),
    ipAddress: text("ipAddress"),
    userAgent: text("userAgent"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const accounts = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: varchar("accountId").notNull(),
    providerId: varchar("providerId").notNull(),
    accessToken: text("accessToken"),
    refreshToken: text("refreshToken"),
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt", { mode: "date" }),
    refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt", { mode: "date" }),
    scope: text("scope"),
    idToken: text("idToken"),
    password: text("password"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export const verifications = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: varchar("identifier").notNull(),
  value: varchar("value").notNull(),
  expiresAt: timestamp("expiresAt", { mode: "date" }).notNull(),
  createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
});

// ─── Quill AI app tables ─────────────────────────────────────────────────────

export const chats = pgTable(
  "chat",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title").notNull().default("New chat"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("chat_user_id_idx").on(table.userId)],
);

export const messages = pgTable(
  "message",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    chatId: text("chatId")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    role: varchar("role", { enum: ["user", "assistant", "system", "tool"] }).notNull(),
    content: text("content").notNull(),
    partsJson: jsonb("partsJson"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("message_chat_id_idx").on(table.chatId),
    index("message_role_created_chat_idx").on(table.role, table.createdAt, table.chatId),
  ],
);

// The read-only link of a chat, made by its owner (src/lib/data/chat-shares.ts). No row: the chat
// is private. Deleting the row, or the chat, turns the link off. Only messages up to `sharedAt`
// are shown, so what is written afterwards stays private.
// Migration: src/db/migrations/2026-12-22-chat-share.sql
export const chatShares = pgTable("chat_share", {
  chatId: text("chatId")
    .primaryKey()
    .references(() => chats.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique("chat_share_token_unique"),
  sharedAt: timestamp("sharedAt").notNull().default(sql`CURRENT_TIMESTAMP`),
});

// One row per answered tool approval request: an approval is good for one answer only
// (src/lib/tools/approvals.ts). The primary key makes the second answer fail. It is scoped to
// the user and the chat, so an id sent in one chat can never use up an approval of another.
// Migration: src/db/migrations/2026-12-15-tool-approval-use-scoped-key.sql
export const toolApprovalUses = pgTable(
  "tool_approval_use",
  {
    approvalId: text("approvalId").notNull(),
    userId: text("userId").notNull(),
    chatId: text("chatId")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    approved: boolean("approved").notNull(),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    primaryKey({ name: "tool_approval_use_pk", columns: [table.userId, table.chatId, table.approvalId] }),
    index("tool_approval_use_chat_idx").on(table.chatId),
  ],
);

export const messageFiles = pgTable(
  "message_file",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    chatId: text("chatId")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    mediaType: text("mediaType").notNull(),
    filename: text("filename"),
    byteSize: integer("byteSize").notNull(),
    dataBase64: text("dataBase64").notNull(),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("message_file_chat_id_idx").on(table.chatId)],
);

export const userEntitlements = pgTable(
  "user_entitlement",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    plan: varchar("plan", { enum: ["free", "trial", "pro", "team"] })
      .notNull()
      .default("free"),
    status: varchar("status", { enum: ["active", "expired", "canceled", "past_due"] })
      .notNull()
      .default("active"),
    trialStartedAt: timestamp("trialStartedAt", { mode: "date" }),
    trialEndsAt: timestamp("trialEndsAt", { mode: "date" }),
    paidStartsAt: timestamp("paidStartsAt", { mode: "date" }),
    paidEndsAt: timestamp("paidEndsAt", { mode: "date" }),
    stripeCustomerId: text("stripeCustomerId"),
    stripeSubscriptionId: text("stripeSubscriptionId"),
    stripePriceId: text("stripePriceId"),
    stripeInvoiceId: text("stripeInvoiceId"),
    webhookProcessedAt: timestamp("webhookProcessedAt", { mode: "date" }),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("user_entitlement_user_id_idx").on(table.userId),
    index("user_entitlement_plan_idx").on(table.plan),
    index("user_entitlement_stripe_customer_id_idx").on(table.stripeCustomerId),
    index("user_entitlement_stripe_subscription_id_idx").on(table.stripeSubscriptionId),
  ],
);

export const modelUsageEvents = pgTable(
  "model_usage_event",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId").references(() => users.id, { onDelete: "set null" }),
    chatId: text("chatId").references(() => chats.id, { onDelete: "set null" }),
    route: varchar("route").notNull(),
    feature: varchar("feature", { enum: ["chat", "image", "canvas-intent"] }).notNull(),
    mode: varchar("mode", { enum: ["fast", "thinking", "advanced"] }),
    provider: varchar("provider").notNull(),
    model: varchar("model").notNull(),
    inputTokens: integer("inputTokens"),
    outputTokens: integer("outputTokens"),
    totalTokens: integer("totalTokens"),
    reasoningTokens: integer("reasoningTokens"),
    cachedInputTokens: integer("cachedInputTokens"),
    imageCount: integer("imageCount").notNull().default(0),
    estimatedCostUsd: doublePrecision("estimatedCostUsd"),
    rawUsage: jsonb("rawUsage"),
    providerMetadata: jsonb("providerMetadata"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("model_usage_event_user_id_idx").on(table.userId),
    index("model_usage_event_chat_id_idx").on(table.chatId),
    index("model_usage_event_model_idx").on(table.model),
    index("model_usage_event_created_at_idx").on(table.createdAt),
  ],
);

export const autopilotWorkflows = pgTable(
  "autopilot_workflow",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name").notNull(),
    prompt: text("prompt").notNull(),
    cronExpression: varchar("cronExpression").notNull(),
    timezone: varchar("timezone").notNull().default("UTC"),
    status: varchar("status", { enum: ["active", "paused"] })
      .notNull()
      .default("active"),
    // "observe" records what a run would do and executes no tool; "active" runs for real.
    // The column default is "active" on purpose: it keeps every workflow created before the
    // column existed running as it did. New workflows are created in "observe" by the API.
    mode: varchar("mode", { enum: ["observe", "active"] })
      .notNull()
      .default("active"),
    // Hash of the Autopilot tool policy at the owner's approval (src/lib/autopilot/tool-policy.ts).
    // NULL on a workflow that predates it: it was approved while Autopilot had no tools.
    policyHash: varchar("policyHash"),
    lastRunAt: timestamp("lastRunAt", { mode: "date" }),
    nextRunAt: timestamp("nextRunAt", { mode: "date" }),
    lastRunStatus: varchar("lastRunStatus", { enum: ["success", "failed", "refused"] }),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("autopilot_workflow_user_id_idx").on(table.userId),
    index("autopilot_workflow_status_idx").on(table.status),
    index("autopilot_workflow_next_run_idx").on(table.nextRunAt),
  ],
);

export const autopilotRuns = pgTable(
  "autopilot_run",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    workflowId: text("workflowId")
      .notNull()
      .references(() => autopilotWorkflows.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: varchar("status", { enum: ["success", "failed", "refused"] }).notNull(),
    // The mode the run executed in. An "observe" run executed no tool.
    mode: varchar("mode", { enum: ["observe", "active"] })
      .notNull()
      .default("active"),
    // Why a run was refused or cut: policy_changed, empty_steps, repeated_steps,
    // tool_failures, empty_response, incomplete_length, incomplete_filter, incomplete_error,
    // incomplete_steps. NULL for an ordinary run.
    reasonCode: varchar("reasonCode"),
    // The tool calls the model made ({ toolName, input }[]); in observe mode, the ones it would make.
    toolCalls: jsonb("toolCalls"),
    summary: text("summary"),
    errorMessage: text("errorMessage"),
    startedAt: timestamp("startedAt").default(sql`CURRENT_TIMESTAMP`),
    completedAt: timestamp("completedAt"),
  },
  (table) => [
    index("autopilot_run_workflow_id_idx").on(table.workflowId),
    index("autopilot_run_user_id_idx").on(table.userId),
    index("autopilot_run_started_at_idx").on(table.startedAt),
  ],
);

// ─── Artifact version history ────────────────────────────────────────────────

export const artifactVersions = pgTable(
  "artifact_version",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    chatId: text("chatId").references(() => chats.id, { onDelete: "set null" }),
    title: varchar("title").notNull(),
    artifactType: varchar("artifactType", {
      enum: ["page", "react-app", "nextjs-bundle", "document"],
    }).notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("artifact_version_user_id_idx").on(table.userId),
    index("artifact_version_chat_id_idx").on(table.chatId),
    index("artifact_version_created_at_idx").on(table.createdAt),
  ],
);

// ─── MCP server catalog ──────────────────────────────────────────────────────

export const mcpServers = pgTable(
  "mcp_server",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name").notNull(),
    url: varchar("url").notNull(),
    description: text("description"),
    authType: varchar("authType", { enum: ["none", "bearer", "basic"] })
      .notNull()
      .default("none"),
    authToken: text("authToken"),
    oauthProvider: varchar("oauthProvider"),
    oauthAuthorizeUrl: text("oauthAuthorizeUrl"),
    oauthTokenUrl: text("oauthTokenUrl"),
    oauthClientId: text("oauthClientId"),
    oauthClientSecretEnc: text("oauthClientSecretEnc"),
    oauthScopes: text("oauthScopes"),
    oauthRedirectUri: text("oauthRedirectUri"),
    oauthAccessTokenEnc: text("oauthAccessTokenEnc"),
    oauthRefreshTokenEnc: text("oauthRefreshTokenEnc"),
    oauthAccessTokenExpiresAt: timestamp("oauthAccessTokenExpiresAt", { mode: "date" }),
    oauthState: text("oauthState"),
    oauthConnectedAt: timestamp("oauthConnectedAt", { mode: "date" }),
    status: varchar("status", { enum: ["connected", "error", "disconnected"] })
      .notNull()
      .default("disconnected"),
    toolCount: integer("toolCount").notNull().default(0),
    lastConnectedAt: timestamp("lastConnectedAt"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("mcp_server_user_id_idx").on(table.userId)],
);

export const mcpServerTools = pgTable(
  "mcp_server_tool",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    serverId: text("serverId")
      .notNull()
      .references(() => mcpServers.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toolName: varchar("toolName").notNull(),
    toolDescription: text("toolDescription"),
    inputSchema: jsonb("inputSchema"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("mcp_server_tool_server_id_idx").on(table.serverId),
    index("mcp_server_tool_user_id_idx").on(table.userId),
  ],
);

// ─── Google Workspace connection ─────────────────────────────────────────────

export const googleConnections = pgTable(
  "google_connection",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("accessToken").notNull(),
    refreshToken: text("refreshToken"),
    expiresAt: timestamp("expiresAt", { mode: "date" }),
    email: varchar("email"),
    displayName: text("displayName"),
    scopes: text("scopes"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("google_connection_user_id_idx").on(table.userId)],
);

export const googleWorkspaceSnapshots = pgTable(
  "google_workspace_snapshot",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    resourceType: varchar("resourceType", { enum: ["drive-file", "google-doc"] }).notNull(),
    operation: varchar("operation", { enum: ["create", "update", "rename", "move", "delete"] }).notNull(),
    resourceId: text("resourceId"),
    beforePayload: jsonb("beforePayload"),
    afterPayload: jsonb("afterPayload"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("google_workspace_snapshot_user_id_idx").on(table.userId),
    index("google_workspace_snapshot_resource_id_idx").on(table.resourceId),
    index("google_workspace_snapshot_created_at_idx").on(table.createdAt),
  ],
);

// ─── GitHub connection (Track C.3 -- safe skeleton, ROADMAP.md) ─────────────
//
// User-installed GitHub App connection. One row per user per GitHub App
// installation. Tokens are stored encrypted (see src/lib/auth/secret-box.ts,
// AES-256-GCM) -- following the mcp-oauth.ts pattern rather than the
// plain-text googleConnections columns above, since App installation
// tokens are short-lived credentials worth protecting at rest even though
// they auto-expire.
//
// NOTE: this table has no live GitHub App behind it yet. installationId
// stays unpopulated until a real GitHub App is registered and its five
// GITHUB_APP_* variables are set (see src/lib/integrations/github-app.ts).
export const githubConnections = pgTable(
  "github_connection",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    /** GitHub App installation ID (numeric, GitHub-assigned at install time) */
    installationId: text("installationId").notNull(),
    /** GitHub account (user or org) the App was installed on */
    accountLogin: varchar("accountLogin").notNull(),
    accountType: varchar("accountType", { enum: ["User", "Organization"] }).notNull(),
    /** Encrypted short-lived installation access token (see secret-box.ts) */
    accessTokenEnc: text("accessTokenEnc"),
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt", { mode: "date" }),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("github_connection_user_id_idx").on(table.userId),
    index("github_connection_installation_id_idx").on(table.installationId),
  ],
);

// ─── GitHub repo selections ──────────────────────────────────────────────────
//
// Per-user record of which repos the user has explicitly authorized Quill
// to read/write in (GitHub App installs are already repo-scoped by GitHub
// itself, but we keep our own mirror so the UI can show "connected repos"
// without an extra GitHub API round trip on every page load).
export const githubRepoSelections = pgTable(
  "github_repo_selection",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** GitHub repo ID (numeric, GitHub-assigned, stable across renames) */
    repoId: text("repoId").notNull(),
    repoFullName: varchar("repoFullName").notNull(),
    defaultBranch: varchar("defaultBranch"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("github_repo_selection_user_id_idx").on(table.userId),
    unique("github_repo_selection_user_repo_uniq").on(table.userId, table.repoId),
  ],
);

// ─── Skills marketplace ───────────────────────────────────────────────────────

export const userSkills = pgTable(
  "user_skill",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    skillId: varchar("skillId").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    config: jsonb("config"),
    installedAt: timestamp("installedAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("user_skill_user_id_idx").on(table.userId),
    index("user_skill_skill_id_idx").on(table.skillId),
    unique("user_skill_user_skill_uniq").on(table.userId, table.skillId),
  ],
);

// ─── Agent action log ────────────────────────────────────────────────────────

// One row per action an agent took for a user: a tool call in the chat or in an Autopilot run,
// an answer to a tool approval, or an audit event (logAuditEvent). A tool call is written as
// "requested" before the tool runs, then updated to "executed" or "failed". Arguments and errors
// are stored masked (src/lib/agent/action-log.ts); no chat text is stored here.
// Migration: src/db/migrations/2026-12-18-agent-action-log.sql
export const agentActionLogs = pgTable(
  "agent_action_log",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: varchar("source", { enum: ["chat", "autopilot", "audit", "claude-code"] }).notNull(),
    // No foreign keys: a row must outlive its chat or workflow, and a chat that is not saved
    // still gets its tool calls logged.
    chatId: text("chatId"),
    workflowId: text("workflowId"),
    requestId: varchar("requestId"),
    action: varchar("action").notNull(),
    risk: varchar("risk"),
    status: varchar("status", { enum: ["requested", "approved", "denied", "executed", "failed"] }).notNull(),
    argsMasked: jsonb("argsMasked"),
    error: text("error"),
    durationMs: integer("durationMs"),
    costUsd: doublePrecision("costUsd"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`).notNull(),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (table) => [
    index("agent_action_log_user_created_idx").on(table.userId, table.createdAt),
    index("agent_action_log_chat_idx").on(table.chatId),
    index("agent_action_log_workflow_idx").on(table.workflowId),
  ],
);

// ─── Rate limit counters ─────────────────────────────────────────────────────
//
// Shared counters for the rate limits (searches per day, requests per minute) when Upstash is
// not configured: every server instance counts in the same row. One row per counter key; a
// row whose window has ended is reused, and old rows are deleted by the hourly cron.
// Migration: src/db/migrations/2026-12-19-rate-limit-counter.sql
export const rateLimitCounters = pgTable(
  "rate_limit_counter",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    resetAt: timestamp("resetAt").notNull(),
  },
  (table) => [index("rate_limit_counter_reset_at_idx").on(table.resetAt)],
);

// ─── Analytics Events ────────────────────────────────────────────────────────

export const analyticsEvents = pgTable(
  "analytics_event",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: varchar("sessionId").notNull(),
    chatId: text("chatId").references(() => chats.id, { onDelete: "set null" }),
    eventType: varchar("eventType").notNull(),
    properties: jsonb("properties"),
    mode: varchar("mode"),
    provider: varchar("provider"),
    model: varchar("model"),
    artifactType: varchar("artifactType"),
    duration: integer("duration"),
    error: text("error"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("analytics_event_user_id_idx").on(table.userId),
    index("analytics_event_session_id_idx").on(table.sessionId),
    index("analytics_event_chat_id_idx").on(table.chatId),
    index("analytics_event_type_idx").on(table.eventType),
    index("analytics_event_created_at_idx").on(table.createdAt),
  ],
);

// ─── RAG (Retrieval-Augmented Generation) ────────────────────────────────────

// pgvector type for Drizzle ORM
const vector = customType<{ data: number[]; driverData: string; config: { dimensions: number } }>({
  dataType(config) {
    return `vector(${config?.dimensions ?? 1536})`;
  },
  fromDriver(value: string) {
    // pgvector returns values like "[0.1,0.2,...]"
    return JSON.parse(value) as number[];
  },
  toDriver(value: number[]) {
    return JSON.stringify(value);
  },
});

export const ragDocuments = pgTable(
  "rag_document",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title").notNull(),
    source: varchar("source").notNull().default("upload"),
    mimeType: varchar("mimeType").notNull().default("text/plain"),
    byteSize: integer("byteSize").notNull().default(0),
    chunkCount: integer("chunkCount").notNull().default(0),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("rag_document_user_id_idx").on(table.userId),
    index("rag_document_created_at_idx").on(table.createdAt),
  ],
);

export const ragChunks = pgTable(
  "rag_chunk",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    documentId: text("documentId")
      .notNull()
      .references(() => ragDocuments.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunkIndex").notNull(),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    metadata: jsonb("metadata"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("rag_chunk_document_id_idx").on(table.documentId), index("rag_chunk_user_id_idx").on(table.userId)],
);

// ─── Universal Mission Inbox ─────────────────────────────────────────────────

export const SESSION_SOURCES = [
  "quill",
  "telegram",
  "gmail",
  "notion",
  "slack",
  "hermes",
  "openclaw",
  "agent",
  "custom",
] as const;
export type SessionSource = (typeof SESSION_SOURCES)[number];

export const externalSessions = pgTable(
  "external_session",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: varchar("source", { enum: SESSION_SOURCES }).notNull().default("custom"),
    sourceId: text("sourceId"),
    title: varchar("title").notNull(),
    summary: text("summary"),
    externalUrl: text("externalUrl"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updatedAt").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("external_session_user_id_idx").on(table.userId),
    index("external_session_source_idx").on(table.source),
    index("external_session_updated_at_idx").on(table.updatedAt),
  ],
);

export const userApiKeys = pgTable(
  "user_api_key",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: varchar("label").notNull().default("default"),
    keyHash: text("keyHash").notNull().unique(),
    createdAt: timestamp("createdAt").default(sql`CURRENT_TIMESTAMP`),
    lastUsedAt: timestamp("lastUsedAt"),
  },
  (table) => [
    index("user_api_key_user_id_idx").on(table.userId),
    index("user_api_key_hash_idx").on(table.keyHash),
  ],
);

// ─── Control of outside agents ────────────────────────────────────────────────
//
// An agent outside Nirlo (today: the Claude Code plugin) is one agent key. Its row in
// "agent_control" is made at its first check, and holds its rules and whether it is stopped.
// Migration: src/db/migrations/2026-12-25-agent-control.sql
export const agentControls = pgTable("agent_control", {
  keyId: text("keyId")
    .primaryKey()
    .references(() => userApiKeys.id, { onDelete: "cascade" }),
  // Only the rules its owner changed: the others follow DEFAULT_RULES (src/lib/agent/control.ts).
  rules: jsonb("rules").$type<Record<string, string>>().default({}).notNull(),
  stoppedAt: timestamp("stoppedAt"),
});

// An action that waits, or waited, for its owner's approval. The command is stored masked.
export const agentRequests = pgTable(
  "agent_request",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    keyId: text("keyId")
      .notNull()
      .references(() => userApiKeys.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: varchar("sessionId"),
    tool: varchar("tool").notNull(),
    risks: jsonb("risks").$type<string[]>().notNull(),
    // An array on its own when the agent did not tell the folder.
    lines: jsonb("lines").$type<string[] | { folder: string; lines: string[] }>().notNull(),
    status: varchar("status", { enum: ["pending", "approved", "denied", "expired"] }).notNull(),
    createdAt: timestamp("createdAt").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
  },
  (table) => [
    index("agent_request_user_status_idx").on(table.userId, table.status),
    index("agent_request_key_idx").on(table.keyId),
  ],
);

// ─── Alerts on the user's devices ─────────────────────────────────────────────
//
// One browser that shows Nirlo's alerts (src/lib/push/). It belongs to the session that turned them
// on: signing out, a new password and the deletion of the account end its alerts with the session.
// Migration: src/db/migrations/2026-12-28-push-subscription.sql
export const pushSubscriptions = pgTable(
  "push_subscription",
  {
    endpoint: text("endpoint").primaryKey(),
    sessionId: text("sessionId")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    locale: varchar("locale", { enum: ["en", "fr"] }).notNull(),
    createdAt: timestamp("createdAt").notNull(),
  },
  (table) => [index("push_subscription_session_idx").on(table.sessionId)],
);

/** Answers of the AI reported by users (src/lib/data/answer-reports.ts). No user: reported without an account. */
export const answerReports = pgTable(
  "answer_report",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId").references(() => users.id, { onDelete: "cascade" }),
    reason: varchar("reason").notNull(),
    answer: text("answer").notNull(),
    createdAt: timestamp("createdAt").notNull(),
  },
  (table) => [
    index("answer_report_user_idx").on(table.userId),
    index("answer_report_created_idx").on(table.createdAt),
  ],
);

/** Accounts that asked to be told when Pro goes on sale (src/lib/data/pro-sale-notices.ts). The address stays in the account. */
export const proSaleNotices = pgTable("pro_sale_notice", {
  userId: text("userId")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  locale: varchar("locale", { enum: ["en", "fr"] }).notNull(),
  createdAt: timestamp("createdAt").notNull(),
});

// ─── Metrics ──────────────────────────────────────────────────────────────────

export const metrics = pgTable(
  "metric",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    metricType: varchar("metric_type", { length: 50 }).notNull(),
    userId: text("userId").references(() => users.id, { onDelete: "set null" }),
    route: varchar("route", { length: 255 }),
    feature: varchar("feature", { length: 100 }),
    value: doublePrecision("value").notNull(),
    metadata: jsonb("metadata"),
    timestamp: timestamp("timestamp", { mode: "date" }).notNull(),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("metric_user_id_idx").on(table.userId),
    index("metric_type_idx").on(table.metricType),
    index("metric_timestamp_idx").on(table.timestamp),
    index("metric_route_idx").on(table.route),
    index("metric_feature_idx").on(table.feature),
  ],
);
