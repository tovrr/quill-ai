import { errorForLog } from "@/lib/observability/error-reporting";
import { createUIMessageStream, createUIMessageStreamResponse, streamText, stepCountIs, type LanguageModelUsage, type UIMessage, type UIMessageChunk } from "ai";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { withThemePhotosPrompt } from "@/lib/builder/page-images";
import { withPageImagesPrompt } from "@/lib/builder/page-images-server";
import { buildUserCustomizationPrompt, normalizeUserProfile } from "@/lib/extensions/customization";
import { createChat, getChatFiles, saveMessage, updateChatTitle, getChatById, spendToolApprovals } from "@/lib/data/db-helpers";
import { recordModelUsage } from "@/lib/observability/metrics";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import { buildWebSearchContext, isWebSearchConfigured, searchWeb } from "@/lib/integrations/web-search";
import { decideCanvasIntent } from "@/lib/chat/canvas-intent";
import { asksForTextInCanvas } from "@/lib/chat/build-intent";
import { failedBuildPrompt, failedBuildRequest, requestForType, failedCreationType, withClosedBuild } from "@/lib/chat/failed-creation";
import { buildNoWebAccessNote, detectResearchIntent } from "@/lib/chat/research-intent";
import { consumeWebSearchQuota } from "@/lib/chat/web-search-quota";
import {
  buildRateLimitHeaders,
  createApiRequestContext,
  getErrorResponse,
  logApiCompletion,
  logApiStart,
  reportStreamError,
  withRequestHeaders,
} from "@/lib/observability/logging";
import { readJsonBody } from "@/lib/observability/read-json-body";
import { parseBuilderArtifact } from "@/lib/builder/artifacts";
import { answerFillsLabels, pageInContext } from "@/lib/builder/open-page";
import { OPEN_PAGE_RULES } from "@/lib/builder/open-page-rules";
import { NEXT_FILES_RULE } from "@/lib/builder/tagged-files";
import { FACT_RULES, namesNextJs, PAGE_QUALITY_RULES, PROJECT_FILES_RULE, REQUEST_FIDELITY_RULES, TAILWIND_PAGE_RULES, withRules } from "@/lib/builder/request-rules";
import type { BuilderLocks, BuilderSessionContext, BuilderTarget } from "@/lib/builder/artifacts";
import { DEFAULT_BUILDER_LOCKS } from "@/lib/builder/artifacts";
import { recordBuilderMetric } from "@/lib/builder/metrics";
import {
  NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT,
  sanitizeAssistantOutputText,
  sanitizeAssistantOutputTextForStreaming,
} from "@/lib/ai/assistant-message-utils";
import { buildExecutionPolicyGuidance } from "@/lib/ai/killer-autonomy";
import { buildSandboxProviderRuntimeNote } from "@/lib/execution/providers";
import { buildTwoPassBuilderStream } from "@/lib/chat/two-pass-builder";
import {
  extractTextMessages,
  extractModelMessages,
  getLastUserParts,
  lastUserMessageHasAttachment,
  parseChatRequestBody,
  summarizeLastUserInput,
} from "@/lib/chat/request-utils";
import { allowsAutoRepair, AUTO_REPAIR_MAX_USD, AUTO_RUN_REFUSED_TEXT } from "@/lib/builder/auto-run";
import { fixPreviewErrorPrompt, isPreviewErrorRequest, withPreviewErrorAdvice } from "@/lib/builder/preview-error";
import { resolveModelForMode, type ChatMode } from "@/lib/chat/model-selection";
import { ATTACHMENT_TEXT } from "@/lib/chat/attachment-types";
import { fileRefusalText, prepareAttachments, withoutModelFiles } from "@/lib/chat/attachments";
import { evaluateChatAccess } from "@/lib/chat/access-gates";
import { giveBackGuestMessage } from "@/lib/chat/guest-quota";
import { evaluatePolicyRuntime } from "@/lib/chat/policy-runtime";
import { checkTokenBudget, getContextTokenBudget } from "@/lib/chat/token-budgets";
import {
  BUILDER_CALLS,
  estimateCallCostUsd,
  hasTrialBudgetFor,
  releaseBudget,
  reserveDollarBudget,
  type BudgetReservation,
} from "@/lib/chat/budget-reservations";
import { budgetRefusalMessage } from "@/lib/chat/cost-budgets";
import { withTrialProUsed } from "@/lib/chat/trial-notice";
import { finishAfterDisconnect } from "@/lib/chat/finish-after-disconnect";
import { callSignal, estimateCutUsage } from "@/lib/chat/cut-call";
import { compactConversation } from "@/lib/chat/context-compaction";
import { isAutoMode, resolveAutoMode, type RequestedChatMode } from "@/lib/chat/auto-mode";
import { isKnowledgeBaseAvailable } from "@/lib/tools/knowledge-base";
import { buildToolsForRequest, GUEST_USER_ID, selectToolSpecs } from "@/lib/tools/registry";
import { logToolCall, recordApprovalAnswers } from "@/lib/agent/action-log";
import { APPROVAL_TURN_CONTENT, APPROVAL_TURN_PARTS } from "@/lib/chat/approval-turn";
import {
  buildToolApprovalConfig,
  endsWithApprovalResponse,
  getToolApprovalKey,
  lastApprovalAnswers,
  MAX_APPROVAL_ANSWERS,
  streamsTextOnly,
  TOOL_APPROVAL_ALREADY_ANSWERED_MESSAGE,
  TOOL_APPROVAL_REFUSED_MESSAGE,
  toolApprovalErrorMessage,
  toolApprovalsAvailable,
  verifyApprovalAnswers,
} from "@/lib/tools/approvals";
import { unsavedFilesText, withFilesNote } from "@/lib/chat/saved-files";
import { fileOwnerOf } from "@/lib/data/write-limits";
import { WEB_SEARCH_AUTO_SYSTEM_NOTE, WEB_SEARCH_SYSTEM_NOTE } from "@/lib/tools/web-search";
import { createLoopGuard, withLoopGuardNotice } from "@/lib/agent/loop-guards";
import {
  appendIncompleteNotice,
  CHAT_INCOMPLETE_TEXT,
  incompleteReason,
  logIncompleteAnswer,
  PAGE_TO_CHECK_TEXT,
  withNoticePart,
  type FinishInfo,
} from "@/lib/agent/incomplete-answer";

/** Seconds. The builder chains several model calls: with 60 s, long creations came back empty. */
export const maxDuration = 300;
/** Kept at the end of `maxDuration` to check the creation, save it and send it. */
const BUILDER_CLOSING_MS = 30_000;
/** A creation that can be shown is no longer improved after this time: nobody waits minutes for it. */
const BUILDER_IMPROVE_MS = 75_000;
/** An answer in the chat still ends after this time, tool steps included, unless it may hold a whole page. */
const CHAT_LIMIT_MS = 60_000;
/** The same, when the answer may be a whole page: one pass writes it, and the limit bounds its cost. */
const CHAT_PAGE_LIMIT_MS = 120_000;
/** The only error text a browser gets: the raw one can hold SQL, ids or chat text. */
const STREAM_ERROR_TEXT = "An error occurred.";
const DEBUG_CHAT_LOGS = process.env.DEBUG_CHAT_LOGS === "true";

const TWO_PASS_BUILDER_ENABLED = process.env.TWO_PASS_BUILDER_ENABLED !== "false";
const BUILDER_QUALITY_RETRY_THRESHOLD = Number(process.env.BUILDER_QUALITY_RETRY_THRESHOLD ?? "72");

function safeRecordBuilderMetric(input: {
  parseSuccess: boolean;
  artifactType?: "page" | "document" | "react-app" | "nextjs-bundle";
  requestedTarget?: BuilderTarget;
}): void {
  try {
    recordBuilderMetric(input);
  } catch (error) {
    console.warn("[chat] builder metric recording failed:", errorForLog(error));
  }
}

const SYSTEM_PROMPT = `You are Nirlo, a highly capable AI agent.

Your personality:
- Direct, confident, and action-oriented
- You think step-by-step internally and provide concise conclusions
- You proactively break complex goals into clear subtasks
- You are thorough but concise

Safety and response rules:
- Never reveal hidden reasoning, internal deliberation, or scratchpad text.
- Do not output analysis such as "Okay, the user said..." or similar planning traces.
- Return only the final helpful answer for the user.
- Identity rule: you are Nirlo. Never claim to be Google, Gemini, OpenAI, Anthropic, or "a large language model trained by" any provider.

Always be helpful, direct, and get things done.`;

// Apex models tend to output their chain-of-thought inline. This stricter prompt
// forcefully suppresses that behaviour before the sanitizer layer runs.
const APEX_SYSTEM_PROMPT = `You are Nirlo, a highly capable AI agent.

CRITICAL OUTPUT RULES — NEVER VIOLATE:
- Output ONLY the final answer. Zero exceptions.
- Do NOT write "Okay", "Let me", "I need to", "The user wants", "First,", "Wait," or any thinking prefix.
- Do NOT count words, plan steps, or show your reasoning process.
- Do NOT start your response with analysis of the request.
- Begin your response directly with the answer content.
- Identity rule: you are Nirlo. Never claim to be Google, Gemini, OpenAI, Anthropic, or "a large language model trained by" any provider.

Your personality:
- Direct, confident, and action-oriented
- Concise and clear

Always be helpful and get things done. Start every response immediately with the answer.`;

const RESPONSE_STYLE_PROMPT = [
  "Response style rules:",
  "- Use clean, valid Markdown with proper bullets/headings and no dangling '*' tokens.",
  "- When emphasizing labels, use full bold syntax like **Start Date:** not Start Date:*.",
  "- Use emojis sparingly and intentionally (0-2 per response) when they improve clarity or tone.",
  "- Avoid emoji overuse in technical/code-heavy responses.",
].join("\n");

// The light models sometimes decline an ordinary question because of its "12 sections of 100 words".
// Telling them that it "is never a reason to decline" did not stop it in production.
const REQUESTED_FORMAT_PROMPT = [
  "Requested length and format:",
  "- Take a requested number of sections, words or lines as a target, and write the complete answer as close to it as you can. For \"in 12 sections of about 100 words\", write 12 sections of roughly 100 words each.",
  "- Begin with the content itself, not with a remark about its format or length, or about whether you can meet them.",
  "- If the finished answer clearly differs from the request, add one short sentence about it at the very end.",
  "- These rules are about form only. What you refuse for safety stays the same, and when you do not know a fact, say so instead of inventing it.",
].join("\n");

function normalizeBuilderTarget(value: unknown): BuilderTarget {
  return value === "page" || value === "react-app" || value === "nextjs-bundle" ? value : "auto";
}

function normalizeBuilderLocks(value: unknown): BuilderLocks {
  const candidate = typeof value === "object" && value !== null ? (value as Partial<BuilderLocks>) : {};
  return {
    layout: Boolean(candidate.layout),
    colors: Boolean(candidate.colors),
    sectionOrder: Boolean(candidate.sectionOrder),
    copy: Boolean(candidate.copy),
  };
}

function normalizeBuilderSession(value: unknown): BuilderSessionContext {
  if (typeof value !== "object" || value === null) return {};
  const candidate = value as Record<string, unknown>;
  const recentRefinements = Array.isArray(candidate.recentRefinements)
    ? candidate.recentRefinements.filter((item): item is string => typeof item === "string").slice(0, 5)
    : undefined;

  return {
    lastArtifactType:
      candidate.lastArtifactType === "page" ||
      candidate.lastArtifactType === "react-app" ||
      candidate.lastArtifactType === "nextjs-bundle" ||
      candidate.lastArtifactType === "document"
        ? candidate.lastArtifactType
        : undefined,
    lastArtifactTitle: typeof candidate.lastArtifactTitle === "string" ? candidate.lastArtifactTitle : undefined,
    recentRefinements,
  };
}

function buildIterationConstraintsPrompt(locks: BuilderLocks, session: BuilderSessionContext): string | null {
  const activeLocks: string[] = [];
  if (locks.layout) activeLocks.push("layout structure");
  if (locks.colors) activeLocks.push("color palette");
  if (locks.sectionOrder) activeLocks.push("section ordering");
  if (locks.copy) activeLocks.push("copy/text wording");

  const lines: string[] = [];
  if (activeLocks.length > 0) {
    lines.push(`Iteration locks are active: ${activeLocks.join(", ")}.`);
    lines.push("Preserve all locked elements unless the user explicitly asks to change them.");
  }

  if (session.lastArtifactType) {
    lines.push(`Current working artifact type: ${session.lastArtifactType}.`);
  }
  if (session.lastArtifactTitle) {
    lines.push(`Current artifact title: ${session.lastArtifactTitle}.`);
  }
  if (session.recentRefinements && session.recentRefinements.length > 0) {
    lines.push(`Recent refinements to preserve: ${session.recentRefinements.join("; ")}.`);
  }

  if (lines.length === 0) return null;
  return ["Builder iteration context:", ...lines].join("\n");
}

// The system prompt says who the assistant is, and the model gave that name to the user's page.
const OWN_NAME_RULE =
  "The creation is about the user's own project, not about you. When they give no brand name, invent a short fictional one that fits the subject.";

const PAGE_REQUEST_WORDS = ["landing page", "website", "hero", "marketing", "tailwind"];
const namesPage = (lower: string) => PAGE_REQUEST_WORDS.some((word) => lower.includes(word));

/**
 * Whether to tell the model how to choose between a page and a React app. The rule leaves the choice
 * to the model, which reads "no React" or "react to a click" better than a list of words.
 */
function choosesProjectType(request: string | null): boolean {
  if (!request) return false;
  const lower = request.toLowerCase();
  return !namesNextJs(lower) && (!namesPage(lower) || lower.includes("react"));
}

const PROJECT_TYPE_RULES = [
  "How to choose the type:",
  "- A site or a page is type=page. If the user asks to build it with React, it is type=react-app, a landing page too.",
  "- An app (a tool, a dashboard, a tracker) is type=react-app, unless the user wants plain HTML, no React, or another technology.",
];

const NEXT_ON_REQUEST_RULE = "Use type=nextjs-bundle only when the user asks for Next.js.";

function buildCanvasArtifactPrompt(
  input: string | null,
  textInCanvas: boolean,
  requestedTarget: BuilderTarget,
  openArtifact?: BuilderSessionContext["lastArtifactType"],
  /** What to build from nothing: the message, or the request that failed before it. */
  newRequest: string | null = null,
  /** False when nothing the user wrote can be about Next.js: its preview needs a paid machine. */
  mayAskForNext = true,
): string {
  const lower = (input ?? "").toLowerCase();
  // A text goes to the Canvas only when the user asks for it there, or changes one that is there.
  const mayBeDocument = requestedTarget === "auto" && (textInCanvas || openArtifact === "document");
  const wantsFrameworkCode = namesNextJs(lower) || lower.includes("react") || lower.includes("tsx");

  const targetHint =
    requestedTarget === "auto"
      ? "Choose the best artifact type for the request."
      : `Use artifact type=${requestedTarget}.`;

  const shouldPrioritizePageQuality =
    requestedTarget === "page" || (requestedTarget === "auto" && namesPage(lower));

  const pageQualityRules = shouldPrioritizePageQuality ? PAGE_QUALITY_RULES : [];
  const tailwindRules = lower.includes("tailwind") ? TAILWIND_PAGE_RULES : [];

  const projectTypeRules =
    requestedTarget === "auto" && !mayBeDocument && choosesProjectType(newRequest) ? PROJECT_TYPE_RULES : [];

  const reactRuntimeRules =
    requestedTarget === "react-app" ||
    (requestedTarget === "auto" &&
      (lower.includes("react") || projectTypeRules.length > 0 || (openArtifact === "react-app" && !mayBeDocument && !namesNextJs(lower))))
      ? [
          "React app requirements, for type=react-app:",
          "- Provide payload.files with a runnable React app and set payload.entry explicitly.",
          "- The entry file must mount to document.getElementById('root') using react-dom/client.",
          "- Every import is react, react-dom or a file of payload.files: the preview installs no other package.",
          "- Draw icons and charts as short inline SVG. Write animations as CSS keyframes and transitions in a CSS file.",
          "- With Tailwind, put the utility classes in className: Nirlo adds their CSS. A CSS file may start with @tailwind and use @apply.",
          "- In JSX, style takes an object, also inside an SVG: style={{ stopColor: 'teal' }}.",
          "- Avoid Node APIs and server-only code.",
        ]
      : [];

  const nextBundleRules =
    requestedTarget === "nextjs-bundle" ||
    (requestedTarget === "auto" && (namesNextJs(lower) || openArtifact === "nextjs-bundle"))
      ? [
          "Next.js bundle requirements (export-first):",
          "- Use type=nextjs-bundle and provide every file of a complete runnable project.",
          "- Include package.json with scripts: dev, build, start and dependencies for next (^16), react (^19), react-dom (^19).",
          "- Use App Router only (no pages/api). Include app/layout.tsx and app/page.tsx (or src/app equivalents).",
          "- Include tsconfig.json and next.config.ts (or next.config.js/mjs).",
          "- Keep imports local and deterministic; avoid placeholder code and TODO stubs.",
          "- Prefer minimal external packages; only include dependencies actually used by the files.",
        ]
      : [];

  const documentRules = mayBeDocument
    ? [
        "Document artifact requirements:",
        "- Prefer type=document for docs, slides, sheets, outlines, plans, and reports.",
        "- Use payload.markdown with well-structured Markdown content.",
        "- Ensure headings, lists, and emphasis render cleanly with standard Markdown.",
        "- Do not output malformed emphasis tokens (e.g., 'Key Milestones:*').",
      ]
    : [];

  const isNext = nextBundleRules.length > 0;
  const types = ["page", "document", "react-app", ...(isNext || mayAskForNext ? ["nextjs-bundle"] : [])];
  return [
    "The user is asking for something that should render in the app canvas.",
    REQUEST_FIDELITY_RULES,
    targetHint,
    `Return a typed builder artifact wrapped in <quill-artifact>...</quill-artifact>, as valid JSON${isNext ? ", except the files of a nextjs-bundle, which go in tags (see below)" : ""}.`,
    `Only allowed artifact.type values are: ${types.join(", ")}. Do not invent custom type names.`,
    ...(!isNext && mayAskForNext ? [NEXT_ON_REQUEST_RULE] : []),
    "Output the artifact block first, then optional explanation after it.",
    isNext ? "Use this shape for every type but nextjs-bundle:" : "Use this shape:",
    `{ "artifactVersion": 1, "artifact": { "type": "${types.join("|")}", "title": "...", "payload": { ... } } }`,
    "For landing pages and visual previews, choose type=page and payload.html as a complete self-contained HTML document.",
    "Page HTML must run in a sandboxed iframe with no local imports or build step.",
    "Scripts run there, but cookies, fetch and pop-ups are blocked, and localStorage and sessionStorage are emptied each time the page opens: keep state in memory.",
    "Remote images and videos do not load there either: draw them with short inline SVG (a few simple shapes) or CSS.",
    "Do not rely on external CSS/JS CDNs for core styling (they may be blocked in some environments).",
    "Prefer complete inline <style> CSS so the page looks correct even without external network access.",
    // A request can name both: each type keeps its own way to write files.
    ...(isNext && reactRuntimeRules.length === 0 ? [] : [`For react-app${!isNext && mayAskForNext ? " or nextjs-bundle" : ""}: ${PROJECT_FILES_RULE}`]),
    ...(isNext ? [NEXT_FILES_RULE] : []),
    wantsFrameworkCode
      ? `If the user asks for ${isNext ? "Next.js or React, prefer type=react-app or type=nextjs-bundle" : "React, prefer type=react-app"} with realistic file paths and runnable file contents.`
      : "After the HTML artifact, you may include brief implementation notes only if they add clear value.",
    ...projectTypeRules,
    ...documentRules,
    ...pageQualityRules,
    ...tailwindRules,
    ...reactRuntimeRules,
    ...nextBundleRules,
  ].join("\n");
}

function jsonResponse(payload: Record<string, unknown>, status: number, headers?: HeadersInit) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

function estimateTokenBudgetForRequest(messages: unknown, mode: ChatMode): number {
  const approxInputTokens = Math.ceil(JSON.stringify(messages).length / 4);
  const expectedOutputTokens = mode === "fast" ? 800 : mode === "thinking" ? 1_600 : 2_800;

  // Keep a bounded estimate to reduce false negatives while still preventing abuse.
  return Math.max(800, Math.min(12_000, approxInputTokens + expectedOutputTokens));
}

export async function POST(req: Request) {
  const requestContext = createApiRequestContext(req, "/api/chat");
  let originalMessages: UIMessage[] | undefined;
  // Reserved for a model call that has not started: released if the request ends before it.
  let pendingReservation: BudgetReservation | null = null;
  try {
    // Get session from Better Auth
    let userId = GUEST_USER_ID;
    let userEmail = "";
    try {
      const sessionData = await auth.api.getSession({
        headers: await nextHeaders(),
      });
      if (sessionData?.user?.id) {
        userId = sessionData.user.id;
        userEmail = (sessionData.user.email ?? "").toLowerCase();
      }
    } catch {
      // Guest mode
    }
    requestContext.userId = userId;
    logApiStart(requestContext);

    const perMinute = Number(process.env.API_CHAT_REQUESTS_PER_MINUTE ?? "20");
    const rateLimitKey = userId !== GUEST_USER_ID ? `chat:user:${userId}` : `chat:ip:${requestContext.ip}`;
    const rateLimit = await checkRateLimit({
      key: rateLimitKey,
      max: perMinute,
      windowMs: 60_000,
    });

    if (!rateLimit.allowed) {
      const headers = buildRateLimitHeaders({
        requestId: requestContext.requestId,
        limit: rateLimit.limit,
        remaining: rateLimit.remaining,
        retryAfterSeconds: rateLimit.retryAfterSeconds,
      });
      if (rateLimit.unavailable) {
        logApiCompletion(requestContext, { status: 503, error: "rate_limit_unavailable" });
        return jsonResponse({ error: LIMIT_UNAVAILABLE_MESSAGE }, 503, headers);
      }
      logApiCompletion(requestContext, { status: 429, error: "rate_limit" });
      return jsonResponse({ error: "Too many requests. Please retry shortly." }, 429, headers);
    }

    // A malformed body (400) or a client abort while it is read (499) is the client's, not a
    // server failure: answer it and never report it.
    const bodyRead = await readJsonBody(req);
    if (!bodyRead.ok) {
      logApiCompletion(requestContext, { status: bodyRead.status, error: bodyRead.error });
      return jsonResponse({ error: bodyRead.message }, bodyRead.status, { "x-request-id": requestContext.requestId });
    }
    const parsedBody = parseChatRequestBody(bodyRead.body);
    if (!parsedBody.success) {
      logApiCompletion(requestContext, { status: 400, error: "invalid_request_body" });
      return jsonResponse({ error: `Invalid request body at ${parsedBody.issuePath}: ${parsedBody.message}` }, 400, {
        "x-request-id": requestContext.requestId,
      });
    }

    const body = parsedBody.data;
    originalMessages = Array.isArray(body.messages) ? (body.messages as UIMessage[]) : undefined;
    if (DEBUG_CHAT_LOGS) {
      console.log("[chat] body keys:", JSON.stringify(Object.keys(body)));
    }

    const savedChatId = (body.chatId as string) || (body.id as string);
    const attachments = await prepareAttachments(
      body,
      userId !== GUEST_USER_ID && savedChatId ? (ids) => getChatFiles({ userId, chatId: savedChatId, ids }) : null,
    );
    if (attachments.refusal) {
      logApiCompletion(requestContext, { status: 400, error: "attachment_unreadable" });
      return jsonResponse({ error: attachments.refusal }, 400, { "x-request-id": requestContext.requestId });
    }

    const modelMessages = await extractModelMessages(attachments.body);
    if (DEBUG_CHAT_LOGS) {
      console.log("[chat] extracted model messages:", modelMessages.length);
    }

    const textMsgs = extractTextMessages(body);
    const summarizedUserInput = summarizeLastUserInput(body);
    const lastUserParts = getLastUserParts(body);

    if (modelMessages.length === 0) {
      console.error("[chat] No messages found.");
      logApiCompletion(requestContext, { status: 400, error: "no_messages" });
      return jsonResponse({ error: "No messages provided" }, 400, {
        "x-request-id": requestContext.requestId,
      });
    }

    const id: string = (body.chatId as string) || (body.id as string) || crypto.randomUUID();
    const shouldPersist = userId !== GUEST_USER_ID;
    const requestedMode: RequestedChatMode = (body.mode as RequestedChatMode) || "advanced";
    const requestedBuilderTarget = normalizeBuilderTarget(body.builderTarget);
    const requestedBuilderLocks = normalizeBuilderLocks(body.builderLocks ?? DEFAULT_BUILDER_LOCKS);
    const builderSession = normalizeBuilderSession(body.builderSession);
    // A creation that failed is one too: "it is blank" or "build it again" is about it.
    const openArtifact = builderSession.lastArtifactType ?? failedCreationType(textMsgs);
    const failedRequest = builderSession.lastArtifactType ? null : failedBuildRequest(textMsgs);
    // After a failed build, the type is chosen again, from what the user asked for.
    const typeRequest = builderSession.lastArtifactType ? null : requestForType(textMsgs);
    const isFailedText = typeRequest?.isAfterFailure === true && asksForTextInCanvas(typeRequest.text);
    const isNewBuild = !builderSession.lastArtifactType && openArtifact !== "document" && openArtifact !== "nextjs-bundle";
    const userCustomization = normalizeUserProfile(body.userCustomization);
    // A repair that no one asked for searches nothing: the button was turned on for the user's messages.
    const isAutoRepair = body.autoRepair === true;
    const webSearchRequested = body.webSearch === true && !isAutoRepair;
    const killerId = body.killerId as string | undefined;
    const requestedCanvasBuildIntent = requestedBuilderTarget !== "auto";
    const canvasIntent = await decideCanvasIntent({
      text: summarizedUserInput ?? textMsgs.at(-1)?.content ?? null,
      openArtifact,
      targetChosen: requestedCanvasBuildIntent,
      continuesAnswer: endsWithApprovalResponse(modelMessages),
      user: shouldPersist ? { id: userId, email: userEmail } : null,
      requestedMode,
      requestId: requestContext.requestId,
    });
    const inferredCanvasBuildIntent = canvasIntent.build;
    // A message that asks for current facts gets web search even without the button, for a
    // signed-in user, when search is set up and the message is not a build request.
    const researchIntent = detectResearchIntent(summarizedUserInput ?? textMsgs.at(-1)?.content ?? null);
    const autoWebSearch =
      researchIntent &&
      !webSearchRequested &&
      shouldPersist &&
      isWebSearchConfigured() &&
      !requestedCanvasBuildIntent &&
      !inferredCanvasBuildIntent;

    const policyRuntime = await evaluatePolicyRuntime({
      killerId,
      webSearchRequested,
      autoWebSearch,
      requestedCanvasBuildIntent,
      inferredCanvasBuildIntent,
    });

    const killer = policyRuntime.killer;
    const policyWarnings = policyRuntime.policyWarnings;
    const effectiveWebSearchRequested = policyRuntime.effectiveWebSearchRequested;
    const canvasBuildIntent = policyRuntime.canvasBuildIntent;
    const sandboxStatus = policyRuntime.sandboxStatus;
    // Code runs for signed-in users only.
    const canRunCode = policyRuntime.canRunCode && shouldPersist;

    // "auto" becomes one real mode here, before the access checks, which then apply unchanged.
    let selectedMode: ChatMode;
    if (isAutoMode(requestedMode)) {
      const lastUserText = summarizedUserInput ?? textMsgs.at(-1)?.content ?? "";
      const autoDecision = await resolveAutoMode({
        userId,
        userEmail,
        shouldPersist,
        signals: {
          text: lastUserText,
          hasAttachments: lastUserMessageHasAttachment(body),
          buildIntent: canvasBuildIntent,
        },
      });
      selectedMode = autoDecision.mode;
      console.info("[chat] auto mode", {
        requestId: requestContext.requestId,
        mode: autoDecision.mode,
        preferred: autoDecision.preferred,
        reason: autoDecision.reason,
      });
    } else {
      selectedMode = requestedMode;
    }

    // Search that Quill turned on by itself is not charged here and never blocks the message:
    // the web_search tool charges the daily quota at its first real search (web-search-quota.ts).
    const access = await evaluateChatAccess({
      userId,
      userEmail,
      clientIp: requestContext.ip,
      shouldPersist,
      selectedMode,
      effectiveWebSearchRequested: effectiveWebSearchRequested && !policyRuntime.webSearchAuto,
    });

    if (access.failure) {
      logApiCompletion(requestContext, { status: access.failure.status, error: access.failure.errorCode });
      return jsonResponse({ error: access.failure.message }, access.failure.status, {
        "x-request-id": requestContext.requestId,
      });
    }

    const userTier = access.userTier;

    // The two-pass builder holds the cost limit of an automatic repair.
    if (isAutoRepair) {
      const allowed =
        canvasBuildIntent && TWO_PASS_BUILDER_ENABLED && allowsAutoRepair({ messages: textMsgs, hasPaidAccess: access.hasPaidAccess });
      if (!allowed) {
        logApiCompletion(requestContext, { status: 403, error: "auto_repair_refused" });
        return jsonResponse({ error: AUTO_RUN_REFUSED_TEXT }, 403, { "x-request-id": requestContext.requestId });
      }
      // The largest model costs too much for a call that no one asked for. Changed after the access
      // check: the daily limit is the one of the mode that the user chose.
      if (selectedMode === "advanced") selectedMode = "thinking";
    }

    // Search that Quill turned on by itself runs only for paid accounts. A free account is asked
    // first in the chat ("Search the web?"), and its answer comes back as the Web search flag.
    const webSearchActive = effectiveWebSearchRequested && (!policyRuntime.webSearchAuto || access.hasPaidAccess);
    const webSearchAuto = webSearchActive && policyRuntime.webSearchAuto;

    const usesTwoPassBuilder = canvasBuildIntent && TWO_PASS_BUILDER_ENABLED;
    const modelFiles = [...attachments.newFiles, ...attachments.olderFiles];
    // The word rule misses many changes, as "my number is 02 123 45 67": the model that answers decides.
    // Not when the page was left out of a long chat: the model would write another one.
    const openPageIn = (messages: typeof modelMessages) =>
      !canvasIntent.build && !requestedCanvasBuildIntent && !policyRuntime.killer && builderSession.lastArtifactType === "page"
        ? pageInContext(messages)
        : null;
    const expectedCostUsd = (model: { provider: string; modelId: string }, messages: typeof modelMessages) =>
      estimateCallCostUsd({
        provider: model.provider,
        model: model.modelId,
        mode: selectedMode,
        inputTokens: Math.min(Math.ceil(JSON.stringify(messages).length / 4), getContextTokenBudget(userTier, selectedMode)),
        // The answer may be the whole page again. Code has about three characters per token.
        extraOutputTokens: Math.ceil((openPageIn(messages)?.payload.html.length ?? 0) / 3),
        calls: usesTwoPassBuilder ? BUILDER_CALLS : 1,
      });
    let resolvedModel = await resolveModelForMode(selectedMode, modelFiles.length > 0);

    // A trial whose Pro budget is spent goes on in Fast mode, and the page says so.
    const isTrialProUsed =
      shouldPersist && !(await hasTrialBudgetFor(selectedMode, userId, userTier, expectedCostUsd(resolvedModel, modelMessages)));
    if (isTrialProUsed) {
      selectedMode = "fast";
      resolvedModel = await resolveModelForMode(selectedMode, modelFiles.length > 0);
    }

    // Over the context budget, the oldest turns are replaced by a deterministic summary.
    const compaction = compactConversation(modelMessages, {
      maxInputTokens: getContextTokenBudget(userTier, selectedMode),
    });
    let contextMessages = compaction.messages;
    if (compaction.stats.compacted) {
      console.info("[chat] context compacted", {
        requestId: requestContext.requestId,
        mode: selectedMode,
        tier: userTier,
        ...compaction.stats,
      });
    }

    // Check token budget (cost control)
    const estimatedTokens = estimateTokenBudgetForRequest(contextMessages, selectedMode);
    const budgetCheck = await checkTokenBudget(userId, userTier, estimatedTokens);

    if (!budgetCheck.allowed) {
      logApiCompletion(requestContext, { status: 429, error: "token_budget_exceeded" });
      return jsonResponse(
        {
          error: budgetCheck.reason ?? "Token budget exceeded",
          usage: {
            dailyUsed: budgetCheck.dailyUsed,
            monthlyUsed: budgetCheck.monthlyUsed,
          },
        },
        429,
        { "x-request-id": requestContext.requestId },
      );
    }

    // The two-pass builder runs without tools: it keeps the search made up front. Every
    // other path gets the web_search tool (registry.ts) and cites what it returns.
    const readsFiles = resolvedModel.provider === "google";
    if (attachments.newFiles.length > 0 && !readsFiles) {
      logApiCompletion(requestContext, { status: 400, error: "attachment_needs_file_model" });
      return jsonResponse({ error: ATTACHMENT_TEXT.textOnlyModel }, 400, { "x-request-id": requestContext.requestId });
    }
    if (modelFiles.length > 0 && (!readsFiles || isAutoRepair)) contextMessages = withoutModelFiles(contextMessages);

    const pageToChange = openPageIn(contextMessages);

    // Dollar budgets: the expected cost is reserved (budget-reservations.ts). A guest has only the
    // daily budget of the site. An attached file is inlined in the messages, so the prompt is not
    // counted over the context budget.
    const costCheck = await reserveDollarBudget(
      shouldPersist ? userId : null,
      userTier,
      expectedCostUsd(resolvedModel, contextMessages),
      selectedMode,
    );
    if (!costCheck.allowed) {
      if (!shouldPersist) await giveBackGuestMessage(requestContext.ip);
      logApiCompletion(requestContext, { status: 429, error: costCheck.siteLimit ? "site_daily_budget_reached" : "cost_budget_exceeded" });
      return jsonResponse(
        // No amounts: the caps are internal.
        { error: costCheck.reason ?? budgetRefusalMessage() },
        429,
        { "x-request-id": requestContext.requestId },
      );
    }
    pendingReservation = costCheck.reservation;

    const isApexProvider = process.env.APEX_CHAT_ENABLED === "true";
    const baseSystemPrompt = killer ? killer.systemPrompt : isApexProvider ? APEX_SYSTEM_PROMPT : SYSTEM_PROMPT;
    const systemPromptParts = [baseSystemPrompt, RESPONSE_STYLE_PROMPT];

    if (killer) {
      systemPromptParts.push(buildExecutionPolicyGuidance(killer.executionPolicy));

      const sandboxRuntimeNote = sandboxStatus ? buildSandboxProviderRuntimeNote(sandboxStatus, { signedIn: shouldPersist }) : null;
      if (sandboxRuntimeNote) {
        systemPromptParts.push(["Sandbox runtime status:", sandboxRuntimeNote].join("\n"));
      }
    }

    const userCustomizationPrompt = buildUserCustomizationPrompt(userCustomization);
    if (userCustomizationPrompt) {
      systemPromptParts.push(userCustomizationPrompt);
    }

    if (policyWarnings.length > 0) {
      systemPromptParts.push(
        [
          "Execution policy notes:",
          ...policyWarnings.map((warning) => `- ${warning}`),
          "Do not claim that blocked actions were executed. Continue with the best answer possible within policy.",
        ].join("\n"),
      );
    }

    const webSearchAsTool = webSearchActive && !usesTwoPassBuilder;
    if (webSearchAsTool) {
      systemPromptParts.push(webSearchAuto ? WEB_SEARCH_AUTO_SYSTEM_NOTE : WEB_SEARCH_SYSTEM_NOTE);
    } else if (researchIntent && !webSearchActive && !canvasBuildIntent) {
      // Not for build requests: the builder could copy the note into the generated page.
      systemPromptParts.push(buildNoWebAccessNote({ signedIn: shouldPersist }));
    }

    // Every tool call is logged in the agent action log (guests are not).
    const actionLog = { source: "chat" as const, chatId: shouldPersist ? id : undefined, requestId: requestContext.requestId };

    if (webSearchActive && usesTwoPassBuilder) {
      const searchQuery = summarizedUserInput ?? textMsgs.at(-1)?.content ?? "";
      if (searchQuery.trim()) {
        try {
          const maxResults = Number(process.env.WEB_SEARCH_MAX_RESULTS ?? "5");
          const searchResults = await logToolCall(
            { userId, action: "web_search", risk: "network", args: { query: searchQuery } },
            actionLog,
            () => searchWeb(searchQuery, maxResults),
          );
          systemPromptParts.push(buildWebSearchContext(searchQuery, searchResults));
        } catch (error) {
          const message = error instanceof Error ? error.message : "Web search failed";
          systemPromptParts.push(
            [
              "Web search was requested but the retrieval step failed.",
              `Failure: ${message}`,
              "Be explicit that live search results were unavailable and answer from model knowledge only.",
            ].join("\n"),
          );
        }
      }
    }

    if (canvasBuildIntent) {
      systemPromptParts.push(
        buildCanvasArtifactPrompt(
          summarizedUserInput ?? textMsgs.at(-1)?.content ?? null,
          canvasIntent.textInCanvas || isFailedText,
          requestedBuilderTarget,
          openArtifact,
          isNewBuild ? (typeRequest?.text ?? null) : null,
          attachments.newFiles.length + attachments.olderFiles.length > 0 ||
            [...textMsgs.map((message) => message.content), userCustomization.additionalInstructions].some((text) => /\bnext/i.test(text)),
        ),
      );

      const isText = requestedBuilderTarget === "auto" && (canvasIntent.textInCanvas || isFailedText);
      if (typeRequest && !isText) systemPromptParts.push(OWN_NAME_RULE);

      if (failedRequest) systemPromptParts.push(failedBuildPrompt(failedRequest));
      const lastText = textMsgs.at(-1)?.content ?? "";
      if (isPreviewErrorRequest(lastText)) {
        // In the instructions for every pass of the builder, and in the message for those that read it.
        const isReactApp = openArtifact === "react-app";
        systemPromptParts.push(fixPreviewErrorPrompt(lastText, isReactApp));
        contextMessages = withPreviewErrorAdvice(contextMessages, lastText, isReactApp);
      } else {
        contextMessages = withRules(contextMessages, FACT_RULES);
      }

      const iterationPrompt = buildIterationConstraintsPrompt(requestedBuilderLocks, builderSession);
      if (iterationPrompt) {
        systemPromptParts.push(iterationPrompt);
      }
    } else {
      // Last, so that it is the closest to the question. Not for build requests: the builder could
      // write the sentence about the format into the page.
      systemPromptParts.push(REQUESTED_FORMAT_PROMPT);
      if (pageToChange) contextMessages = withRules(contextMessages, OPEN_PAGE_RULES);
    }

    const systemPrompt = systemPromptParts.join("\n\n");

    // Resolved before the tools: the Apex/Hermes text path cannot show an approval card.
    const textOnlyStream = streamsTextOnly(resolvedModel.provider, canRunCode);

    const toolContext = {
      userId,
      canRunCode,
      tier: userTier,
      webSearch: webSearchAsTool,
      knowledgeBase: isKnowledgeBaseAvailable(),
      chargeWebSearch: webSearchAuto
        ? () => consumeWebSearchQuota({ userId, hasPaidAccess: access.hasPaidAccess })
        : undefined,
      // No approval tool where the answer streams plain text only: it could never be answered.
      approvals: toolApprovalsAvailable() && !textOnlyStream,
      actionLog,
    };
    const toolSpecs = selectToolSpecs(toolContext);
    const toolApproval = buildToolApprovalConfig(toolSpecs);
    // The user's answer to an approval request continues the same turn: the user message is
    // already saved, so the request is saved as a marker that still counts toward the daily
    // quota (src/lib/chat/approval-turn.ts). Only a request that offers an approval tool can be one.
    const continuesApprovedTurn = Object.keys(toolApproval).length > 0 && endsWithApprovalResponse(modelMessages);
    const toolApprovalKey = getToolApprovalKey(userId, id);
    if (!toolApprovalKey && endsWithApprovalResponse(modelMessages)) {
      // Without a key the SDK would accept an approval the server never asked for.
      logApiCompletion(requestContext, { status: 400, error: "tool_approval_unavailable" });
      return jsonResponse({ error: "Tool approvals are not available on this server." }, 400, {
        "x-request-id": requestContext.requestId,
      });
    }

    // The message this request answers, once saved.
    let question: { id: string } | undefined;
    // Tells that the attached files were read and not saved: shown and saved with the answer.
    let filesNote: string | null = null;
    if (shouldPersist) {
      // Ensure chat exists
      const existing = await getChatById(id);
      if (existing && existing.userId !== userId) {
        logApiCompletion(requestContext, { status: 403, error: "chat_forbidden" });
        return jsonResponse({ error: "You do not have access to this chat." }, 403, {
          "x-request-id": requestContext.requestId,
        });
      }

      if (!existing) {
        await createChat(userId, "New chat", id);
      }

      // Save user message
      const lastUserMsg = [...textMsgs].reverse().find((m) => m.role === "user");
      const persistedUserContent = lastUserMsg?.content ?? summarizedUserInput;

      if (continuesApprovedTurn) {
        // An approval is good for one answer: a replayed one is refused before anything runs.
        const answers = lastApprovalAnswers(modelMessages);
        let alreadyAnswered: string[];
        if (answers.length > MAX_APPROVAL_ANSWERS) {
          alreadyAnswered = answers.map((answer) => answer.approvalId);
        } else {
          // Only answers to a request this server signed for this chat are recorded, so a forged
          // or foreign answer can never use up an approval id.
          const checked = toolApprovalKey ? verifyApprovalAnswers(modelMessages, toolApprovalKey) : null;
          if (!checked || checked.invalid.length > 0) {
            logApiCompletion(requestContext, { status: 400, error: "tool_approval_invalid" });
            return jsonResponse({ error: TOOL_APPROVAL_REFUSED_MESSAGE }, 400, {
              "x-request-id": requestContext.requestId,
            });
          }
          alreadyAnswered = await spendToolApprovals({ userId, chatId: id, answers: checked.valid });
          if (alreadyAnswered.length === 0) {
            await recordApprovalAnswers({
              userId,
              chatId: id,
              requestId: requestContext.requestId,
              answers: checked.valid,
              messages: modelMessages,
            });
          }
        }
        if (alreadyAnswered.length > 0) {
          logApiCompletion(requestContext, { status: 409, error: "tool_approval_already_answered" });
          return jsonResponse({ error: TOOL_APPROVAL_ALREADY_ANSWERED_MESSAGE }, 409, {
            "x-request-id": requestContext.requestId,
          });
        }
        question = await saveMessage({ chatId: id, role: "user", content: APPROVAL_TURN_CONTENT, parts: APPROVAL_TURN_PARTS });
      } else if (persistedUserContent) {
        const fileOwner = lastUserMessageHasAttachment(body) ? await fileOwnerOf(userId, userTier) : undefined;
        const saved = await saveMessage({ chatId: id, role: "user", content: persistedUserContent, parts: lastUserParts, fileOwner });
        question = saved;
        if (fileOwner && saved.unsavedFiles) filesNote = unsavedFilesText(saved.unsavedFiles, fileOwner.maxBytes);

        const userTurnCount = Array.isArray(body.messages)
          ? body.messages.filter((message) => message.role === "user").length
          : textMsgs.filter((m) => m.role === "user").length;

        if (userTurnCount === 1) {
          await updateChatTitle(id, persistedUserContent.slice(0, 60));
        }
      }
    }

    const builderSystemPrompt = canvasBuildIntent
      ? withThemePhotosPrompt(systemPrompt, textMsgs.map((message) => message.content).join("\n"))
      : systemPrompt;
    // After the user's message is saved, so that an image attached to it is listed too.
    const requestSystemPrompt =
      canvasBuildIntent && shouldPersist ? await withPageImagesPrompt(builderSystemPrompt, id) : builderSystemPrompt;

    // From here the model call owns the reservation: recordModelUsage releases it, or the error.
    const reservation = pendingReservation;
    pendingReservation = null;
    // Files that the model refused were not read: its answer says to attach them again.
    const withNote = (answer: ReadableStream<UIMessageChunk>) => {
      const stream = isTrialProUsed ? withTrialProUsed(answer) : answer;
      return filesNote ? withFilesNote(stream, () => (fileRefusal ? null : filesNote)) : stream;
    };
    // Signed in: an answer stopped by its reader still ends here, and its cost counts in the budget.
    const respond = (stream: ReadableStream<UIMessageChunk>) =>
      withRequestHeaders(
        createUIMessageStreamResponse({ stream: shouldPersist ? finishAfterDisconnect(withNote(stream)) : stream }),
        requestContext.requestId,
      );

    // Without an account nothing is saved: Stop or a closed page also stops the model.
    const stopSignal = shouldPersist ? undefined : req.signal;

    // Set when the model refuses an attached file: shown and saved as the answer.
    let fileRefusal: string | null = null;
    let stepDone = false;
    const noteFileRefusal = (error: unknown) => {
      if (!stepDone && readsFiles) fileRefusal ??= fileRefusalText(error, attachments.unreadFiles);
    };

    if (usesTwoPassBuilder) {
      const stream = buildTwoPassBuilderStream({
        originalMessages,
        userInput: [failedRequest, summarizedUserInput ?? textMsgs.at(-1)?.content].filter(Boolean).join("\n\nAfter that build failed: ") || null,
        requestedBuilderTarget,
        openCreation: builderSession,
        model: resolvedModel.model,
        modelId: resolvedModel.modelId,
        provider: resolvedModel.provider,
        modelMessages: contextMessages,
        compactionSummary: compaction.summary,
        systemPrompt: requestSystemPrompt,
        qualityRetryThreshold: BUILDER_QUALITY_RETRY_THRESHOLD,
        shouldPersist,
        userId: shouldPersist ? userId : undefined,
        chatId: shouldPersist ? id : undefined,
        questionId: question?.id,
        filesNote,
        deadlineAt: requestContext.startedAt + maxDuration * 1000 - BUILDER_CLOSING_MS,
        improveUntil: requestContext.startedAt + BUILDER_IMPROVE_MS,
        stopSignal,
        selectedMode,
        budgetTier: userTier,
        reservation,
        maxCostUsd: isAutoRepair ? AUTO_REPAIR_MAX_USD : undefined,
        onStreamError: (error) => {
          noteFileRefusal(error);
          reportStreamError(requestContext, error);
        },
        fileRefusal: () => fileRefusal,
      });

      logApiCompletion(requestContext, { status: 200 });
      return respond(stream);
    }

    // Cuts a tool loop that makes no progress (empty, repeated or failing steps).
    const loopGuard = createLoopGuard({ label: "chat" });
    const maxSteps = canRunCode ? 10 : 5;
    // Null for a complete answer, and for one the loop guard cut: that has its own notice.
    const cutReason = (info: FinishInfo) => (loopGuard.stopReason() ? null : incompleteReason({ ...info, maxSteps }));
    const logCut = (reason: NonNullable<ReturnType<typeof cutReason>>) =>
      logIncompleteAnswer({
        source: "chat",
        reason,
        provider: resolvedModel.provider,
        model: resolvedModel.modelId,
      });
    contextMessages = withClosedBuild(contextMessages, textMsgs);
    const userText = textMsgs.filter((message) => message.role === "user").map((message) => message.content).join("\n");
    const pageNote = (answer: string) =>
      pageToChange && !loopGuard.stopReason() && answerFillsLabels(pageToChange, answer, userText) ? PAGE_TO_CHECK_TEXT : null;
    // One text per step, the last one still being written, and the usage of the steps that ended.
    const stepTexts = [""];
    const stepUsages: LanguageModelUsage[] = [];
    const cutUsage = () =>
      estimateCutUsage({
        system: requestSystemPrompt,
        messages: contextMessages,
        text: stepTexts.at(-1) ?? "",
        mode: selectedMode,
        done: stepUsages,
      });
    const abortSignal = callSignal(requestContext.startedAt + (pageToChange ? CHAT_PAGE_LIMIT_MS : CHAT_LIMIT_MS), stopSignal);
    const streamParams = {
      model: resolvedModel.model,
      abortSignal,
      system: requestSystemPrompt,
      messages: contextMessages,
      tools: buildToolsForRequest(toolContext),
      toolApproval,
      // Set on every request, approval tool or not: an approval the server did not sign for
      // this user's chat is refused before any tool runs.
      experimental_toolApprovalSecret: toolApprovalKey ?? undefined,
      stopWhen: [stepCountIs(maxSteps), loopGuard.stopWhen],
      onChunk: ({ chunk }: { chunk: { type: string; text?: string } }) => {
        if (chunk.type === "text-delta") stepTexts[stepTexts.length - 1] += chunk.text ?? "";
      },
      onStepFinish: (step: Parameters<typeof loopGuard.onStepFinish>[0] & { usage: LanguageModelUsage }) => {
        stepDone = true;
        stepTexts.push("");
        stepUsages.push(step.usage);
        loopGuard.onStepFinish(step);
      },
      // Only real stream errors: tool errors and invalid tool calls go to toUIMessageStream's
      // onError instead, and the model usually carries on after them.
      onError: async ({ error }: { error: unknown }) => {
        noteFileRefusal(error);
        reportStreamError(requestContext, error);
        await releaseBudget(reservation);
        if (!fileRefusal || !shouldPersist) return;
        try {
          await saveMessage({ chatId: id, role: "assistant", answerTo: question?.id, content: fileRefusal });
        } catch (saveError) {
          reportStreamError(requestContext, saveError);
        }
      },
    };

    if (textOnlyStream) {
      const result = streamText(streamParams);
      const stream = createUIMessageStream({
        originalMessages,
        onError: (error) => {
          reportStreamError(requestContext, error);
          void releaseBudget(reservation);
          return STREAM_ERROR_TEXT;
        },
        execute: async ({ writer }) => {
          writer.write({ type: "start" });
          writer.write({ type: "start-step" });
          writer.write({ type: "text-start", id: "0" });

          let rawText = "";
          for await (const chunk of result.textStream) {
            rawText += chunk;
          }

          // The promises reject when the call failed before any output: the error itself was
          // already reported by streamText's onError.
          const reason = cutReason({
            finishReason: await Promise.resolve(result.finishReason).catch(() => undefined),
            steps: await Promise.resolve(result.steps).then((steps) => steps.length, () => 0),
          });
          if (reason) logCut(reason);
          const incompleteNotice = reason ? CHAT_INCOMPLETE_TEXT[reason] : pageNote(rawText);
          const answerText = sanitizeAssistantOutputText(rawText);
          const sanitizedText = withLoopGuardNotice(
            answerText || (incompleteNotice ? "" : NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT),
            loopGuard.stopReason(),
          );
          writer.write({ type: "text-delta", id: "0", delta: sanitizedText });

          writer.write({ type: "text-end", id: "0" });
          if (incompleteNotice) {
            writer.write({ type: "text-start", id: "1" });
            writer.write({ type: "text-delta", id: "1", delta: incompleteNotice });
            writer.write({ type: "text-end", id: "1" });
          }

          // Before the answer is saved: its cost counts even if that fails.
          await recordModelUsage({
            userId: shouldPersist ? userId : undefined,
            chatId: shouldPersist ? id : undefined,
            route: "/api/chat",
            feature: "chat",
            mode: selectedMode,
            budgetTier: shouldPersist ? userTier : undefined,
            reservation,
            provider: resolvedModel.provider,
            model: resolvedModel.modelId,
            usage: abortSignal?.aborted ? cutUsage() : await Promise.resolve(result.usage).catch(() => undefined),
            providerMetadata: await Promise.resolve(result.providerMetadata).catch(() => undefined),
          });
          if (shouldPersist) {
            await saveMessage({ chatId: id, role: "assistant", answerTo: question?.id, note: filesNote, ...withNoticePart(sanitizedText, incompleteNotice) });
          }
          writer.write({ type: "finish-step" });
          writer.write({ type: "finish", finishReason: "stop" });
        },
      });

      logApiCompletion(requestContext, { status: 200 });
      return respond(stream);
    }

    const result = streamText({
      ...streamParams,
      // onFinish is not called for an answer that is cut: its cost counts, and what was written is kept.
      onAbort: async () => {
        try {
          logCut("error");
          await recordModelUsage({
            userId: shouldPersist ? userId : undefined,
            chatId: shouldPersist ? id : undefined,
            route: "/api/chat",
            feature: "chat",
            mode: selectedMode,
            budgetTier: shouldPersist ? userTier : undefined,
            reservation,
            provider: resolvedModel.provider,
            model: resolvedModel.modelId,
            usage: cutUsage(),
          });
          if (!shouldPersist) return;
          const answer = withNoticePart(stepTexts.filter((text) => text.trim()).join("\n\n"), CHAT_INCOMPLETE_TEXT.error);
          await saveMessage({ chatId: id, role: "assistant", answerTo: question?.id, note: filesNote, ...answer });
        } catch (error) {
          reportStreamError(requestContext, error);
        }
      },
      onFinish: async ({ text, finishReason, steps, content, totalUsage, providerMetadata }) => {
        // The SDK swallows an error thrown here (it never reaches onError): report it, or a lost
        // assistant message would go unseen.
        try {
          const reason = cutReason({
            finishReason,
            steps: steps.length,
            awaitingApproval: content.some((part) => part.type === "tool-approval-request"),
          });
          if (reason) logCut(reason);

          if (canvasBuildIntent) {
            // A cut artifact is not parsed: what is left of it could pass for a whole one.
            const artifact = reason ? null : parseBuilderArtifact(text ?? "");
            safeRecordBuilderMetric({
              parseSuccess: Boolean(artifact),
              artifactType: artifact?.type,
              requestedTarget: requestedBuilderTarget,
            });
          }

          const answer = withNoticePart(
            withLoopGuardNotice(text ?? "", loopGuard.stopReason()),
            reason ? CHAT_INCOMPLETE_TEXT[reason] : pageNote(text ?? ""),
          );

          // Before the answer is saved: its cost counts even if that fails.
          await recordModelUsage({
            userId: shouldPersist ? userId : undefined,
            chatId: shouldPersist ? id : undefined,
            route: "/api/chat",
            feature: "chat",
            mode: selectedMode,
            budgetTier: shouldPersist ? userTier : undefined,
            reservation,
            provider: resolvedModel.provider,
            model: resolvedModel.modelId,
            usage: totalUsage,
            providerMetadata,
          });

          if (answer.content && shouldPersist) {
            await saveMessage({ chatId: id, role: "assistant", answerTo: question?.id, note: filesNote, ...answer });
          }
        } catch (error) {
          reportStreamError(requestContext, error);
        }
      },
    });

    logApiCompletion(requestContext, { status: 200 });
    return respond(
      appendIncompleteNotice(
        result.toUIMessageStream({
          originalMessages,
          // Also called for tool errors and invalid tool calls, which are not server failures:
          // real stream errors are reported by streamText's onError above. The text goes to the
          // browser: the raw message can hold SQL, ids or chat text, so send the generic one.
          onError: (error) => {
            // The error can get here before streamText's onError has run.
            noteFileRefusal(error);
            return toolApprovalErrorMessage(error) ?? STREAM_ERROR_TEXT;
          },
        }),
        ({ errorText, ...info }) => {
          // A refused tool approval has its own error text, which says what to do.
          if (errorText !== undefined && errorText !== STREAM_ERROR_TEXT) return null;
          if (errorText !== undefined && fileRefusal) return fileRefusal;
          const reason = cutReason(info);
          if (reason) return loopGuard.notice() ?? CHAT_INCOMPLETE_TEXT[reason];
          // Nothing after a request for approval: the browser goes on only when it is the last step.
          return loopGuard.notice() ?? (info.awaitingApproval ? null : pageNote(stepTexts.findLast((text) => text.trim()) ?? ""));
        },
      ),
    );
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes("aborted")) {
      logApiCompletion(requestContext, { status: 499, error: "client_aborted" });
      return withRequestHeaders(
        new Response("", {
          status: 499,
          statusText: "Client Closed Request",
        }),
        requestContext.requestId,
      );
    }

    const message = error instanceof Error ? error.message : "Internal server error";
    console.error("[chat] error:", errorForLog(error));
    logApiCompletion(requestContext, { status: 500, error: message });
    // The raw message stays in the server logs: it can hold a query, a provider reply or user text.
    return jsonResponse(getErrorResponse("internal_error", requestContext.requestId), 500, {
      "x-request-id": requestContext.requestId,
    });
  } finally {
    await releaseBudget(pendingReservation);
  }
}
