import { errorForLog } from "@/lib/observability/error-reporting";
import { createUIMessageStream, streamText, type ModelMessage, type UIMessage } from "ai";
import { sanitizeForPrompt } from "@/lib/prompt-sanitizer";
import { saveMessage, createArtifactVersion } from "@/lib/data/db-helpers";
import { releaseBudget, type BudgetReservation } from "@/lib/chat/budget-reservations";
import { recordModelUsage } from "@/lib/observability/metrics";
import { estimateTextCostUsd, resolveTextPrice } from "@/lib/observability/model-prices";
import { recordBuilderMetric } from "@/lib/builder/metrics";
import { analyzeArtifactQuality, parseBuilderArtifact, unreadableReason, type ArtifactQuality, type BuilderArtifact, type BuilderSessionContext, type BuilderTarget } from "@/lib/builder/artifacts";
import { losesCompanyName } from "@/lib/chat/company-name";
import { losesLabels, withoutLabelRemarks } from "@/lib/builder/fact-labels";
import { KEEP_FACTS_RULE, PROJECT_FILES_RULE, REQUEST_FIDELITY_RULES } from "@/lib/builder/request-rules";
import { CHANGES_FORMAT, currentProject, hasChanges, isProject, PROJECT_CHANGES_RULE, readCreation, readImprovement, withoutNewProjectTag } from "@/lib/builder/project-changes";
import { completeCreation } from "@/lib/builder/next-project";
import { NEXT_FILES_RULE, toTaggedFiles } from "@/lib/builder/tagged-files";
import { pageHasOwnStyles } from "@/lib/builder/page-styles";
import { paleTitles } from "@/lib/builder/pale-title";
import { NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT, sanitizeAssistantOutputText } from "@/lib/ai/assistant-message-utils";
import { validateGeneratedModule, validatePageScripts, type CheckBudget, type ValidationIssue, type ValidationResult } from "@/lib/tools/validator";
import { classifyRewrite, type RewriteStop } from "@/lib/agent/loop-guards";
import {
  BUILDER_INCOMPLETE_TEXT,
  incompleteReason,
  logIncompleteAnswer,
  type IncompleteReason,
} from "@/lib/agent/incomplete-answer";
import { sanitizeMessagesKeepingSummary } from "@/lib/chat/context-compaction";
import { callSignal, estimateCutUsage } from "@/lib/chat/cut-call";
import { endlessOutputCheck, textOf } from "@/lib/chat/endless-output";
import { buildStepChunk, writtenSoFar, type BuildPass } from "@/lib/chat/build-steps";
import { withKeepAlive } from "@/lib/chat/keep-alive";
import { BUILD_FAILED_TEXT } from "@/lib/chat/failed-creation";
import { readSharedCreation } from "@/lib/chat/shared-creation";
import type { UserTier } from "@/lib/chat/token-budgets";

type ChatMode = "fast" | "thinking" | "advanced";

type LanguageUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  [key: string]: unknown;
};

type TwoPassBuilderParams = {
  originalMessages?: UIMessage[];
  userInput: string | null;
  requestedBuilderTarget: BuilderTarget;
  /** The creation the user has open, which can be an older one of the chat. */
  openCreation?: BuilderSessionContext;
  model: Parameters<typeof streamText>[0]["model"];
  modelId: string;
  provider: "google" | "openrouter" | "apex" | "hermes";
  modelMessages: ModelMessage[];
  /** The compaction summary in `modelMessages`, if the history was compacted. */
  compactionSummary?: string | null;
  systemPrompt: string;
  qualityRetryThreshold: number;
  shouldPersist: boolean;
  userId?: string;
  chatId?: string;
  selectedMode: ChatMode;
  /** Budget tier of the user, for the monthly dollar budget alert (cost-budgets.ts). */
  budgetTier?: UserTier;
  /** The budget reserved for the whole build. */
  reservation?: BudgetReservation | null;
  /** The most the whole build may cost (US dollars). No limit by default. */
  maxCostUsd?: number;
  /** The saved message the page answers. */
  questionId?: string;
  /** Saved after the answer, when the attached files were not saved. */
  filesNote?: string | null;
  /** When the build must be over (ms): the platform stops the request soon after, and everything is lost. */
  deadlineAt?: number;
  /** Until when a creation that can already be shown is still improved (ms). The deadline by default. */
  improveUntil?: number;
  /** Stops the build when nobody waits for it any more. */
  stopSignal?: AbortSignal;
  /** Called for a model stream error or a failure of the builder itself (for error reports). */
  onStreamError?: (error: unknown) => void;
  /** The text that replaces the general one when the model refused an attached file. */
  fileRefusal?: () => string | null;
};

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

const CHANGES_ONLY = `Return only the changes to the files below. ${CHANGES_FORMAT}`;

const BLOCK_FORMAT =
  " wrapped in <quill-artifact>...</quill-artifact>: valid JSON, and for a nextjs-bundle a JSON header, then one <quill-file> tag per file.";

function buildBuilderCriticPrompt(input: string | null, requestedTarget: BuilderTarget, draft: string): string {
  return [
    "You are a strict UI/code quality reviewer for Nirlo builder artifacts.",
    `Requested target: ${requestedTarget}`,
    "Review the draft artifact and return concise, actionable issues only.",
    "First compare the draft with the user request: list what it names and the draft lacks or does not make work, then what the draft adds without being asked.",
    "Then check: artifact validity, mobile responsiveness, accessibility basics, visual hierarchy, and implementation completeness.",
    "Never suggest a section or feature the request does not call for. Parts kept from earlier turns of an edited artifact are fine. Never suggest removing a file.",
    KEEP_FACTS_RULE,
    "Return max 10 bullets, ordered by impact.",
    "",
    "User request:",
    input ?? "(not provided)",
    "",
    "Draft artifact:",
    draft,
  ].join("\n");
}

function buildBuilderRewritePrompt(input: string | null, critic: string, draft: string, isProjectDraft: boolean): string {
  return [
    "Improve the draft using the critic feedback.",
    isProjectDraft ? CHANGES_ONLY : `Return only one final artifact block${BLOCK_FORMAT}`,
    "Do not include analysis text before the artifact.",
    "Ensure the artifact is internally consistent and renderable.",
    "The user request wins over the critic feedback.",
    REQUEST_FIDELITY_RULES,
    KEEP_FACTS_RULE,
    "",
    "User request:",
    input ?? "(not provided)",
    "",
    "Critic feedback:",
    critic,
    "",
    "Draft artifact:",
    draft,
  ].join("\n");
}

function buildArtifactRepairPrompt(
  input: string | null,
  requestedTarget: BuilderTarget,
  candidateOutput: string,
): string {
  return [
    "You must output exactly one valid Quill artifact envelope and nothing else.",
    "Required format: <quill-artifact>{...}</quill-artifact> with valid JSON, and for a nextjs-bundle the format below.",
    `Requested target: ${requestedTarget}`,
    "Allowed artifact.type values only: page, document, react-app, nextjs-bundle.",
    `For react-app: ${PROJECT_FILES_RULE}`,
    NEXT_FILES_RULE,
    "Do not include analysis, preface text, markdown fences, or commentary.",
    "If the candidate already contains useful content, convert it into the best valid artifact envelope.",
    REQUEST_FIDELITY_RULES,
    KEEP_FACTS_RULE,
    "",
    "User request:",
    input ?? "(not provided)",
    "",
    "Candidate output to repair:",
    candidateOutput,
  ].join("\n");
}

/** A first version takes 5 to 40 s. One that is not finished after this time is started again, once. */
const DRAFT_MS = 85_000;
/** No second start with less time than this. */
const MIN_DRAFT_MS = 20_000;
const SECOND_DRAFT_RULE = [
  "A first attempt was stopped because it did not end. Keep this one compact.",
  "Draw every picture with a few simple shapes, a CSS gradient or an emoji.",
].join("\n");

const UNREADABLE_DRAFT_RULE = [
  "A first attempt could not be read: its format was not valid. Keep this one compact, and close every tag and every string.",
  "Inside a JSON string, write every double quote as \\\" and every line break as \\n. In the code, prefer single quotes.",
].join("\n");

/** About what the critic's short list takes. */
const CRITIC_MS = 5_000;

const REPAIRABLE_KINDS = new Set(["syntax", "json", "import"]);
/** How many validation issues the repair prompt and the visible note list. */
const MAX_LISTED_ISSUES = 20;
const MAX_NOTE_ISSUES = 5;

function issueLine(issue: ValidationIssue): string {
  // File names and messages come from model-generated code: one line each, so a list stays a list.
  return `${issue.file}${issue.line ? `:${issue.line}:${issue.column}` : ""} ${issue.message}`.replace(/\s+/g, " ").trim();
}

/**
 * Whether a failed validation is worth one repair call: the code has syntax, JSON or import
 * errors. A refused path or a size limit is not something the model can be asked to "fix".
 */
export function isRepairableValidation(result: ValidationResult | undefined): boolean {
  if (!result || result.success) return false;
  const issues = result.issues ?? [];
  return issues.length > 0 && issues.every((issue) => REPAIRABLE_KINDS.has(issue.kind));
}

export function buildValidationRepairPrompt(
  input: string | null,
  requestedTarget: BuilderTarget,
  artifactText: string,
  issues: ValidationIssue[],
  totalIssues: number = issues.length,
  isPage = false,
): string {
  const listed = issues.slice(0, MAX_LISTED_ISSUES).map((issue) => `- ${sanitizeForPrompt(issueLine(issue))}`);
  return [
    "The generated code has errors that stop it from running. Fix every one of them.",
    "Keep the same artifact type, files, layout, colours, section order and copy; change only what the fixes need.",
    isPage
      ? "A text with an apostrophe goes in double quotes, in every script of the page."
      : "If an import points at a missing file, add that file or remove the import.",
    isPage ? `Return only one corrected artifact block${BLOCK_FORMAT}` : CHANGES_ONLY,
    "Do not include commentary.",
    REQUEST_FIDELITY_RULES,
    KEEP_FACTS_RULE,
    `Requested target: ${requestedTarget}`,
    "",
    "Errors (file:line:column message):",
    ...listed,
    totalIssues > listed.length ? `- … ${totalIssues - listed.length} more` : "",
    "",
    "User request:",
    input ?? "(not provided)",
    "",
    "Current artifact:",
    artifactText,
  ]
    .filter((line, i, all) => line !== "" || all[i - 1] !== "")
    .join("\n");
}

/** For all the checks of one creation together, the one of its repair included. */
export const CREATION_CHECK_MS = 3_000;

/** The full number of issues: the validator lists at most VALIDATION_LIMITS.maxIssues of them. */
export function issueCount(result: ValidationResult): number {
  return result.totalIssues ?? result.issues?.length ?? 0;
}

/**
 * Whether a repaired bundle replaces the original: it must validate, or have fewer issues that
 * are all syntax, JSON or import errors. A refused path or a size limit stops the validator at
 * one issue and leaves the rest of the bundle unchecked, so such a repair is never kept. Nor is one
 * whose check was stopped before its end: its issues cannot be counted.
 */
export function shouldAcceptValidationRepair(before: ValidationResult, after: ValidationResult | undefined): boolean {
  if (!after) return false;
  if (after.success) return true;
  return !after.isPartial && isRepairableValidation(after) && issueCount(after) < issueCount(before);
}

/**
 * Whether a repaired bundle still has every file of the original. The prompt asks the model to
 * keep files, layout and copy; this makes sure a small valid stub never replaces a richer bundle.
 */
export function keepsAllFiles(original: BuilderArtifact, repaired: BuilderArtifact): boolean {
  const filesOf = (a: BuilderArtifact) => Object.keys((a.payload as { files?: Record<string, string> }).files ?? {});
  const kept = new Set(filesOf(repaired));
  return filesOf(original).every((file) => kept.has(file));
}

/** How much of a page a repair must leave: it corrects a script, and a short page is another page. */
const REPAIRED_PAGE_MIN = 0.8;

/** The artifact in a repair's answer, or null when it lost a part of the original. */
function readRepair(text: string, original: BuilderArtifact): BuilderArtifact | null {
  if (isProject(original)) {
    const repaired = readImprovement(text, original);
    return repaired && keepsAllFiles(original, repaired) ? repaired : null;
  }
  const repaired = parseBuilderArtifact(text);
  if (original.type !== "page" || repaired?.type !== "page") return null;
  return repaired.payload.html.length >= original.payload.html.length * REPAIRED_PAGE_MIN ? repaired : null;
}

/** The short note shown under an artifact whose code still has errors. */
export function formatValidationNote(result: ValidationResult): string {
  const issues = result.issues ?? [];
  const total = Math.max(issueCount(result), issues.length);
  const shown = issues.slice(0, MAX_NOTE_ISSUES).map((issue) => `- \`${issueLine(issue).replace(/`/g, "'")}\``);
  return [
    `**Heads-up:** Nirlo found ${total} problem${total === 1 ? "" : "s"} in the generated code that may stop it from running:`,
    ...shown,
    total > shown.length ? `- … and ${total - shown.length} more` : "",
    "Ask me to fix them, or edit the files before you run the app.",
  ]
    .filter(Boolean)
    .join("\n");
}

function isBundle(artifact: BuilderArtifact | null): artifact is Extract<BuilderArtifact, { type: "react-app" | "nextjs-bundle" }> {
  return Boolean(artifact && (artifact.type === "react-app" || artifact.type === "nextjs-bundle"));
}

async function validateArtifactCode(artifact: BuilderArtifact | null, budget: CheckBudget): Promise<ValidationResult | undefined> {
  try {
    if (artifact?.type === "page") return await validatePageScripts(artifact.payload.html, budget);
    if (!isBundle(artifact)) return undefined;
    const files = (artifact.payload as { files?: Record<string, string> }).files;
    if (!files || Object.keys(files).length === 0) return undefined;
    return await validateGeneratedModule(files, artifact.type === "react-app", budget);
  } catch (err) {
    console.warn("[two-pass-builder] artifact validation failed:", errorForLog(err));
    return undefined;
  }
}

function mergeUsage(current: LanguageUsage | undefined, next: LanguageUsage | undefined): LanguageUsage | undefined {
  if (!current) return next;
  if (!next) return current;

  const merged: LanguageUsage = { ...current };
  for (const [key, value] of Object.entries(next)) {
    const currentValue = merged[key];
    if (typeof value === "number" && typeof currentValue === "number") {
      merged[key] = currentValue + value;
      continue;
    }

    if (typeof value === "number" && currentValue === undefined) {
      merged[key] = value;
      continue;
    }

    if (merged[key] === undefined) {
      merged[key] = value;
    }
  }

  return merged;
}

type PassResult = {
  text: string;
  usage: LanguageUsage | undefined;
  providerMetadata: Record<string, unknown> | undefined;
  /** Cut by a time limit, or because it would not end. */
  timedOut: boolean;
  /** Why the pass did not finish; its text is then never used as a result. */
  incomplete: Exclude<IncompleteReason, "step-limit"> | null;
};

/**
 * Reads one model call to its end. Never throws: a call that fails, before or during its
 * stream, is an incomplete pass (streamText's onError has already reported the error).
 */
async function readPass(
  result: ReturnType<typeof streamText>,
  signal: AbortSignal | undefined,
  /** What the call is counted for when it is cut, from the text it wrote. */
  cutUsage: (text: string) => LanguageUsage,
  /** Called with each new piece of the text: true stops the call. */
  stopIf: (piece: string) => boolean,
): Promise<PassResult> {
  let text = "";
  let streamFailed = false;
  try {
    for await (const chunk of result.textStream) {
      text += chunk;
      if (stopIf(chunk)) break;
    }
  } catch {
    streamFailed = true;
  }
  if (signal?.aborted) {
    return { text, usage: cutUsage(text), providerMetadata: undefined, timedOut: true, incomplete: "error" };
  }
  const settle = <T>(value: PromiseLike<T>) => Promise.resolve(value).catch(() => undefined);
  const finishReason = streamFailed ? undefined : await settle(result.finishReason);
  const reason = incompleteReason({ finishReason });
  return {
    text,
    usage: await settle(result.usage),
    providerMetadata: await settle(result.providerMetadata),
    timedOut: false,
    incomplete: reason === "step-limit" ? "error" : reason,
  };
}

function toArtifactEnvelopeText(artifact: {
  type: "page" | "document" | "react-app" | "nextjs-bundle";
  title?: string;
  payload: unknown;
  metadata?: Record<string, unknown>;
}): string {
  const envelope = {
    artifactVersion: 1,
    artifact: {
      type: artifact.type,
      ...(artifact.title ? { title: artifact.title } : {}),
      ...(artifact.metadata ? { metadata: artifact.metadata } : {}),
      payload: artifact.payload,
    },
  };

  return `<quill-artifact>\n${JSON.stringify(envelope, null, 2)}\n</quill-artifact>`;
}

/**
 * Whether the quality retry replaces the artifact. It does when it reaches the threshold, when
 * it simply scores better than the original, or when a page that had no CSS of its own now has
 * some: an unstyled page is capped low, and a styled retry is worth keeping even below target.
 */
/** How far below the original a newly styled page retry may score and still replace it. */
export const NEWLY_STYLED_MAX_SCORE_DROP = 10;

export function shouldAcceptQualityRetry(input: {
  original: BuilderArtifact;
  originalScore: number;
  originalIssues?: string[];
  retried: BuilderArtifact;
  retriedScore: number;
  retriedIssues?: string[];
  threshold: number;
}): boolean {
  if (input.retriedScore >= input.threshold) return true;
  if (input.retriedScore > input.originalScore) return true;
  const newlyStyled =
    input.original.type === "page" &&
    input.retried.type === "page" &&
    !pageHasOwnStyles(input.original.payload.html) &&
    pageHasOwnStyles(input.retried.payload.html);
  if (!newlyStyled) return false;
  // Gaining CSS must not cost the page its content: keep the score close and add no new issue.
  if (input.retriedScore < input.originalScore - NEWLY_STYLED_MAX_SCORE_DROP) return false;
  const originalIssues = new Set(input.originalIssues ?? []);
  return (input.retriedIssues ?? []).every((issue) => originalIssues.has(issue));
}

/** What an issue takes from the score in analyzeArtifactQuality. */
const ISSUE_COST = 18;

/**
 * The quality of a new creation. A title that cannot be read asks for the retry, whatever the
 * threshold, and always costs something: the same page with a readable title scores more.
 */
export function builderQuality(artifact: BuilderArtifact, threshold: number): ArtifactQuality {
  const quality = analyzeArtifactQuality(artifact);
  const [title] = artifact.type === "page" ? paleTitles(artifact.payload.html) : [];
  if (!title) return quality;
  return {
    ...quality,
    score: Math.max(0, Math.min(quality.score - ISSUE_COST, threshold - 1)),
    issues: [
      ...quality.issues,
      `The title "${title}" is white on a pale background and cannot be read. Use dark text in its section, or a dark background, and keep the rest of the page as it is.`,
    ],
  };
}

/** A creation as the model must write it. */
function toModelText(artifact: BuilderArtifact): string {
  return toTaggedFiles(artifact) ?? toArtifactEnvelopeText(artifact);
}

/**
 * The projects of the chat, saved as JSON, in the format the model must write: it copies what it sees.
 * A React app is written in JSON when it is new, and with tags when it is changed.
 */
export function withTaggedProjects(messages: ModelMessage[], isChange = false): ModelMessage[] {
  const tagged = (text: string) => {
    if (!text.trimStart().startsWith("<quill-artifact>")) return text;
    const artifact = parseBuilderArtifact(text);
    const project = artifact && (isChange || artifact.type === "nextjs-bundle") && toTaggedFiles(artifact);
    // The note under a project, about errors left in its code, stays.
    return project ? project + (text.split("</quill-artifact>")[1] ?? "") : text;
  };
  return messages.map((message) => {
    if (message.role !== "assistant") return message;
    if (typeof message.content === "string") return { ...message, content: tagged(message.content) };
    return { ...message, content: message.content.map((part) => (part.type === "text" ? { ...part, text: tagged(part.text) } : part)) };
  });
}

/** Code has fewer characters per token than prose. */
const CHARACTERS_PER_TOKEN = 3;

/** How long an answer may be for its call to stay within the budget; undefined when nothing limits it. */
export function affordableOutputTokens(input: {
  provider: string;
  model: string;
  promptLength: number;
  budgetUsd: number;
}): number | undefined {
  const { price } = resolveTextPrice(input.provider, input.model);
  if (input.budgetUsd === Infinity || price.outputPerMillionUsd === 0) return undefined;
  const promptUsd = (input.promptLength / CHARACTERS_PER_TOKEN / 1_000_000) * price.inputPerMillionUsd;
  return Math.max(1, Math.floor(((input.budgetUsd - promptUsd) / price.outputPerMillionUsd) * 1_000_000));
}

export function buildTwoPassBuilderStream(params: TwoPassBuilderParams) {
  const {
    originalMessages,
    userInput,
    requestedBuilderTarget,
    openCreation,
    model,
    modelId,
    provider,
    modelMessages,
    compactionSummary = null,
    systemPrompt,
    qualityRetryThreshold,
    shouldPersist,
    userId,
    chatId,
    questionId,
    filesNote,
    deadlineAt = Infinity,
    improveUntil = deadlineAt,
    stopSignal,
    selectedMode,
    budgetTier,
    reservation,
    maxCostUsd = Infinity,
    onStreamError,
    fileRefusal,
  } = params;
  const reportModelError = ({ error }: { error: unknown }) => onStreamError?.(error);

  const safeUserInput = userInput ? sanitizeForPrompt(userInput) : null;
  const request = safeUserInput ?? "";
  // The compaction summary keeps its tags, role labels and line breaks; its text is sanitized.
  const sanitizedMessages = sanitizeMessagesKeepingSummary(modelMessages || [], compactionSummary, sanitizeForPrompt);
  // Asked to change a project, the model writes only the files it changes.
  const base = currentProject(sanitizedMessages, { open: openCreation, target: requestedBuilderTarget });
  const safeModelMessages = withTaggedProjects(sanitizedMessages, base !== null);

  const stream = createUIMessageStream({
    originalMessages,
    onError: (error) => {
      onStreamError?.(error);
      // The build stopped before its usage was recorded.
      void releaseBudget(reservation);
      // Same text the AI SDK sends by default: the raw message can hold SQL, ids or chat text.
      return "An error occurred.";
    },
    execute: async ({ writer }) => {
      writer.write({ type: "start" });
      writer.write({ type: "start-step" });

      let aggregatedUsage: LanguageUsage | undefined;
      const spentUsd = () =>
        estimateTextCostUsd({
          provider,
          model: modelId,
          inputTokens: aggregatedUsage?.inputTokens,
          outputTokens: aggregatedUsage?.outputTokens,
        });
      // Whether the last call gave nothing to use: the page does not show it as done.
      let previousFailed = false;
      const runPass = async (
        name: BuildPass,
        call: Pick<Parameters<typeof streamText>[0], "system" | "messages" | "prompt">,
        until = deadlineAt,
      ) => {
        writer.write(buildStepChunk(name, previousFailed || name === "restart"));
        const written = writtenSoFar();
        const endless = new AbortController();
        const signal = callSignal(until, stopSignal, endless.signal);
        const instructions = [call.system, call.prompt].filter((part) => typeof part === "string").join("\n");
        const isEndless = endlessOutputCheck(() => `${instructions}\n${textOf(call.messages ?? [])}`);
        const promptLength = instructions.length + textOf(call.messages ?? []).length;
        const maxOutputTokens = affordableOutputTokens({ provider, model: modelId, promptLength, budgetUsd: maxCostUsd - spentUsd() });
        const pass = await readPass(
          streamText({ onError: reportModelError, model, abortSignal: signal, maxOutputTokens, ...call } as Parameters<typeof streamText>[0]),
          signal,
          (text) =>
            estimateCutUsage({
              system: instructions,
              messages: call.messages,
              text,
              mode: selectedMode,
            }),
          (piece) => {
            const progress = written(piece, Date.now());
            if (progress) writer.write(progress);
            if (!isEndless(piece)) return false;
            console.warn(JSON.stringify({ event: "builder.endless_output", provider, model: modelId, step: name }));
            endless.abort();
            return true;
          },
        );
        // Counted even when the pass was cut: the tokens were spent.
        aggregatedUsage = mergeUsage(aggregatedUsage, pass.usage);
        previousFailed = pass.incomplete !== null;
        if (pass.incomplete) {
          logIncompleteAnswer({ source: "builder", reason: pass.incomplete, provider, model: modelId, step: name });
        }
        return pass;
      };

      const logUnreadable = (step: string, text: string) => {
        previousFailed = true;
        console.warn(
          JSON.stringify({ event: "builder.unreadable_step", provider, model: modelId, step, reason: unreadableReason(text), length: text.length }),
        );
      };

      let isRestarted = false;
      let draftStartedAt = Date.now();
      const draftSystem = base ? `${systemPrompt}\n\n${PROJECT_CHANGES_RULE}` : systemPrompt;
      let draft = await runPass("draft", { system: draftSystem, messages: safeModelMessages }, Math.min(deadlineAt, draftStartedAt + DRAFT_MS));
      const canPayAgain = maxCostUsd - spentUsd() >= spentUsd();
      if (draft.timedOut && !stopSignal?.aborted && deadlineAt - Date.now() > MIN_DRAFT_MS && canPayAgain) {
        draftStartedAt = Date.now();
        isRestarted = true;
        const system = `${draftSystem}\n\n${SECOND_DRAFT_RULE}`;
        draft = await runPass("second-draft", { system, messages: safeModelMessages });
      }

      // A cut draft ends the build here: the next passes would spend more calls on half a page,
      // and nothing of it is shown, parsed or saved as a version.
      if (draft.incomplete) {
        const notice = fileRefusal?.() ?? BUILDER_INCOMPLETE_TEXT[draft.timedOut ? "length" : draft.incomplete];
        safeRecordBuilderMetric({ parseSuccess: false, requestedTarget: requestedBuilderTarget });
        writer.write({ type: "text-start", id: "final" });
        writer.write({ type: "text-delta", id: "final", delta: notice });
        writer.write({ type: "text-end", id: "final" });
        // Before the message is saved: the cost counts even if that fails.
        await recordModelUsage({
          userId: shouldPersist ? userId : undefined,
          chatId: shouldPersist ? chatId : undefined,
          route: "/api/chat",
          feature: "chat",
          mode: selectedMode,
          budgetTier: shouldPersist ? budgetTier : undefined,
          reservation,
          provider,
          model: modelId,
          usage: aggregatedUsage,
          providerMetadata: { ...draft.providerMetadata, builderTwoPass: true, builderIncomplete: draft.incomplete },
        });
        if (shouldPersist && chatId) {
          await saveMessage({ chatId, role: "assistant", answerTo: questionId, note: fileRefusal?.() ? null : filesNote, content: notice, parts: [{ type: "text", text: notice }] });
        }
        writer.write({ type: "finish-step" });
        writer.write({ type: "finish", finishReason: "stop" });
        return;
      }
      const draftArtifact = completeCreation(readCreation(draft.text, base, request));
      const draftProject = isProject(draftArtifact) ? draftArtifact : null;
      const draftText = draftProject ? toModelText(draftProject) : draft.text;
      // A pass that writes the whole creation again takes about as long as the draft did.
      const fullPassMs = (Date.now() - draftStartedAt) * 1.2;
      const fullPassUsd = spentUsd() * 1.2;
      const hasRoomFor = (ms: number, until = improveUntil) =>
        !stopSignal?.aborted && until - Date.now() > ms && maxCostUsd - spentUsd() >= fullPassUsd;

      // The next passes would see an unreadable change, but not its project: what they write would
      // take the place of the whole project. Start again from the chat, which holds it.
      const isLostChange = !draftArtifact && (base !== null || hasChanges(draft.text));

      const improve = async () => {
        if (isLostChange) return null;
        if (!hasRoomFor(fullPassMs + CRITIC_MS)) return null;
        // The critic only gives advice: a cut list is still usable, so its stop reason is logged only.
        const critic = await runPass("critic", {
          prompt: buildBuilderCriticPrompt(safeUserInput, requestedBuilderTarget, draftText),
        }, improveUntil);
        if (!hasRoomFor(fullPassMs)) return null;
        // A list that was cut is used all the same.
        previousFailed = !critic.text.trim();
        return runPass("rewrite", {
          system: systemPrompt,
          prompt: buildBuilderRewritePrompt(safeUserInput, withoutLabelRemarks(critic.text), draftText, draftProject !== null),
        }, improveUntil);
      };
      const rewrite = await improve();

      const improved = rewrite && !rewrite.incomplete ? (draftProject ? readImprovement(rewrite.text, draftProject) : readCreation(rewrite.text, null, request)) : null;
      const keepsLabels = (step: string, before: BuilderArtifact, after: BuilderArtifact) => {
        if (!losesLabels(before, after) && !losesCompanyName(before, after, userInput ?? "")) return true;
        console.warn(JSON.stringify({ event: "builder.lost_labels", provider, model: modelId, step }));
        return false;
      };
      // A rewrite that fills a label of the draft makes the fact up: like an unreadable one, it leaves the draft.
      const rewritten = improved && draftArtifact && !keepsLabels("rewrite", draftArtifact, improved) ? null : improved;
      let finalText = isProject(rewritten) ? toModelText(rewritten) : (rewrite?.text ?? draftText);
      let finalMetadata = rewrite ? rewrite.providerMetadata : draft.providerMetadata;

      // A rewrite that is cut, empty, or the same as the draft adds nothing: keep the draft,
      // which is complete, and skip the repair and quality passes, which would only spend
      // more calls on it.
      const rewriteStop: RewriteStop | "incomplete_rewrite" | "no_time_for_rewrite" | "unreadable_change" | null = !rewrite
        ? isLostChange ? "unreadable_change" : "no_time_for_rewrite"
        : rewrite.incomplete
          ? "incomplete_rewrite"
          : classifyRewrite(draftText, finalText);
      if (rewriteStop) {
        console.warn(JSON.stringify({ event: "builder.loop_guard.rewrite_stopped", code: rewriteStop }));
        finalText = draftText;
      }
      let artifact = rewriteStop ? draftArtifact : rewritten;

      // The draft is a whole answer too: when it can be read, it is better than an unreadable rewrite.
      if (!artifact && !rewriteStop) {
        previousFailed = true;
        artifact = draftArtifact;
        if (artifact) finalText = draftText;
      }

      if (!artifact && !isLostChange && (!rewriteStop || !rewrite || rewrite.timedOut) && hasRoomFor(fullPassMs, deadlineAt)) {
        logUnreadable(rewriteStop ? "draft" : "rewrite", finalText);
        const repair = await runPass("repair", {
          system: systemPrompt,
          prompt: buildArtifactRepairPrompt(safeUserInput, requestedBuilderTarget, finalText),
        });
        const repairedArtifact = repair.incomplete ? null : parseBuilderArtifact(repair.text);
        if (repairedArtifact) {
          finalText = repair.text;
          artifact = repairedArtifact;
          finalMetadata = repair.providerMetadata;
        } else if (!repair.incomplete) {
          logUnreadable("repair", repair.text);
        }
      }

      // The repair works from the broken text and often keeps its fault: start again from the request, once.
      if (!artifact && !isRestarted && (isLostChange || readSharedCreation(finalText)) && hasRoomFor(fullPassMs, deadlineAt)) {
        const system = `${draftSystem}\n\n${UNREADABLE_DRAFT_RULE}`;
        const restart = await runPass("restart", { system, messages: safeModelMessages });
        artifact = restart.incomplete ? null : readCreation(restart.text, base, request);
        if (artifact) {
          finalText = isProject(artifact) ? toModelText(artifact) : restart.text;
          finalMetadata = restart.providerMetadata;
        } else if (!restart.incomplete) {
          logUnreadable("restart", restart.text);
        }
      }

      if (artifact && !rewriteStop) {
        const quality = builderQuality(artifact, qualityRetryThreshold);
        if (quality.score < qualityRetryThreshold && hasRoomFor(fullPassMs)) {
          const qualityRetryPrompt = [
            "Improve this artifact to meet production quality.",
            `Current score: ${quality.score}/100. Target: >= ${qualityRetryThreshold}.`,
            quality.issues.length > 0 ? `Critical issues: ${quality.issues.join("; ")}` : "",
            quality.recommendations.length > 0 ? `Recommendations: ${quality.recommendations.join("; ")}` : "",
            isProject(artifact) ? CHANGES_ONLY : `Return only one corrected artifact block${BLOCK_FORMAT}`,
            "Do not include commentary.",
            REQUEST_FIDELITY_RULES,
            KEEP_FACTS_RULE,
            "",
            "User request:",
            safeUserInput ?? "(not provided)",
            "",
            "Current artifact:",
            finalText,
          ]
            .filter(Boolean)
            .join("\n");

          const retry = await runPass("quality-retry", { system: systemPrompt, prompt: qualityRetryPrompt }, improveUntil);
          const retriedArtifact = retry.incomplete ? null : isProject(artifact) ? readImprovement(retry.text, artifact) : readCreation(retry.text, null, request);
          if (retriedArtifact) {
            const retriedQuality = builderQuality(retriedArtifact, qualityRetryThreshold);
            const acceptRetry = shouldAcceptQualityRetry({
              original: artifact,
              originalScore: quality.score,
              originalIssues: quality.issues,
              retried: retriedArtifact,
              retriedScore: retriedQuality.score,
              retriedIssues: retriedQuality.issues,
              threshold: qualityRetryThreshold,
            });
            if (acceptRetry && keepsLabels("quality-retry", artifact, retriedArtifact)) {
              finalText = isProject(retriedArtifact) ? toModelText(retriedArtifact) : retry.text;
              artifact = retriedArtifact;
              finalMetadata = retry.providerMetadata;
            }
          }
          if (artifact !== retriedArtifact) previousFailed = true;
        }
      }

      safeRecordBuilderMetric({
        parseSuccess: Boolean(artifact),
        artifactType: artifact?.type,
        requestedTarget: requestedBuilderTarget,
      });

      artifact = completeCreation(artifact);
      if (artifact) {
        finalText = toArtifactEnvelopeText(artifact);
      }

      const checkBudget: CheckBudget = { leftMs: CREATION_CHECK_MS };
      let artifactValidationResult = await validateArtifactCode(artifact, checkBudget);
      // A repair is kept only once it is checked: without the time for that, it would be paid for nothing.
      const canCheckAgain = checkBudget.leftMs >= CREATION_CHECK_MS / 2;
      let validationRepair: { attempted: boolean; accepted: boolean; issuesBefore: number; issuesAfter?: number } | undefined;
      // One repair call when the code has syntax, JSON or import errors; a rewrite the loop guard
      // stopped gets none, like the quality retry. A draft that left too little time for a rewrite gets one,
      // and more time than an improvement: without it, the user would get a creation that does not run.
      if (artifact && (!rewriteStop || !rewrite || rewrite.timedOut) && artifactValidationResult && isRepairableValidation(artifactValidationResult) && canCheckAgain && hasRoomFor(fullPassMs, deadlineAt)) {
        const before = artifactValidationResult;
        validationRepair = { attempted: true, accepted: false, issuesBefore: issueCount(before) };
        try {
          const repair = await runPass("validation-repair", {
            system: systemPrompt,
            prompt: buildValidationRepairPrompt(safeUserInput, requestedBuilderTarget, toModelText(artifact), before.issues ?? [], issueCount(before), artifact.type === "page"),
          });
          const repaired = repair.incomplete ? null : completeCreation(readRepair(repair.text, artifact));
          // Half of the time left is kept for the draft, which may have to take its place below.
          const keptMs = draftArtifact && artifact !== draftArtifact ? checkBudget.leftMs / 2 : 0;
          checkBudget.leftMs -= keptMs;
          const after = await validateArtifactCode(repaired, checkBudget);
          checkBudget.leftMs += keptMs;
          validationRepair.issuesAfter = after ? issueCount(after) : undefined;
          // Code that builds comes first: only a repair that still has errors is refused for a lost label.
          if (repaired && shouldAcceptValidationRepair(before, after) && (keepsLabels("validation-repair", artifact, repaired) || after?.success)) {
            artifact = repaired;
            finalText = toArtifactEnvelopeText(repaired);
            artifactValidationResult = after;
            finalMetadata = repair.providerMetadata;
            validationRepair.accepted = true;
          }
        } catch (err) {
          console.warn("[two-pass-builder] validation repair failed:", errorForLog(err));
        }
      }
      // The rewrite broke what the draft had right, and the repair did not mend it: the draft runs.
      if (draftArtifact && artifact !== draftArtifact && artifactValidationResult && !artifactValidationResult.success) {
        const draftValidation = await validateArtifactCode(draftArtifact, checkBudget);
        if (draftValidation?.success) {
          artifact = draftArtifact;
          finalText = toArtifactEnvelopeText(draftArtifact);
          artifactValidationResult = draftValidation;
          finalMetadata = draft.providerMetadata;
        }
      }
      const validationNote =
        artifact && artifactValidationResult && isRepairableValidation(artifactValidationResult)
          ? formatValidationNote(artifactValidationResult)
          : null;

      if (!artifact) {
        if (hasChanges(finalText) || readSharedCreation(finalText)) {
          console.warn(JSON.stringify({ event: "builder.unreadable_artifact", provider, model: modelId }));
          finalText = BUILD_FAILED_TEXT;
        } else {
          finalText = sanitizeAssistantOutputText(withoutNewProjectTag(finalText)).trim() || NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT;
        }
      }

      if (!finalText.trim()) {
        finalText = NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT;
      }

      writer.write({ type: "text-start", id: "final" });
      writer.write({ type: "text-delta", id: "final", delta: finalText });
      writer.write({ type: "text-end", id: "final" });
      // A separate text part: the message bubble shows an artifact part as a card and hides any
      // text inside it.
      if (validationNote) {
        writer.write({ type: "text-start", id: "validation-note" });
        writer.write({ type: "text-delta", id: "validation-note", delta: validationNote });
        writer.write({ type: "text-end", id: "validation-note" });
      }

      // Before the message is saved: the cost counts even if that fails.
      await recordModelUsage({
        userId: shouldPersist ? userId : undefined,
        chatId: shouldPersist ? chatId : undefined,
        route: "/api/chat",
        feature: "chat",
        mode: selectedMode,
        budgetTier: shouldPersist ? budgetTier : undefined,
        reservation,
        provider,
        model: modelId,
        usage: aggregatedUsage,
        providerMetadata: {
          ...finalMetadata,
          builderTwoPass: true,
          ...(rewriteStop ? { builderLoopGuard: rewriteStop } : {}),
          artifactValidation: artifactValidationResult,
          ...(validationRepair ? { artifactValidationRepair: validationRepair } : {}),
        },
      });

      if (finalText.trim() && shouldPersist && chatId) {
        await saveMessage({
          chatId,
          role: "assistant",
          answerTo: questionId,
          note: filesNote,
          content: validationNote ? `${finalText}\n\n${validationNote}` : finalText,
          parts: validationNote
            ? [
                { type: "text", text: finalText },
                { type: "text", text: validationNote },
              ]
            : [{ type: "text", text: finalText }],
        });
      }

      if (artifact && shouldPersist && userId) {
        try {
          await createArtifactVersion({
            userId,
            chatId: chatId ?? undefined,
            title: artifact.title ?? requestedBuilderTarget,
            artifactType: artifact.type,
            payload: artifact.payload,
          });
        } catch (err) {
          console.warn("[two-pass-builder] artifact version save failed:", errorForLog(err));
        }
      }

      writer.write({ type: "finish-step" });
      writer.write({ type: "finish", finishReason: "stop" });
    },
  });
  return withKeepAlive(stream);
}
