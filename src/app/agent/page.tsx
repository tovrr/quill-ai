"use client";

export const dynamic = "force-dynamic";

import { Suspense, useCallback, useRef, useEffect, useState, useMemo, useSyncExternalStore } from "react";
import dynamicImport from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  ArrowPathIcon,
  Bars3Icon,
  ExclamationCircleIcon,
  PencilSquareIcon,
} from "@heroicons/react/24/outline";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { regeneratePayload } from "@/lib/chat/attachment-types";
import { chatTitleToSave, UNNAMED_CHAT_TITLE } from "@/lib/chat/chat-title";
import { chatErrorText } from "@/lib/chat/error-text";
import { buildAgentChatRequestBody } from "@/lib/chat/agent-chat-request";
import { IMAGE_FAILED_TEXT } from "@/lib/chat/generated-images";
import { requestGeneratedImage } from "@/lib/chat/image-request";
import { denyUnfinishedApprovals } from "@/lib/ai/approval-ui";
import { CONTINUE_PROMPT, markInterrupted } from "@/lib/agent/incomplete-answer";
import type { ChatOnFinishCallback, FileUIPart, UIMessage } from "ai";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { DesktopSidebar } from "@/components/layout/DesktopSidebar";
import { Sidebar } from "@/components/layout/Sidebar";
import { ChatHomeSuggestions, ChatHomeTitle } from "@/components/agent/ChatHome";
import { ConfirmEmailNotice } from "@/components/auth/ConfirmEmailNotice";
import { TrialNotice } from "@/components/agent/TrialNotice";
import { TRIAL_PRO_USED_CHUNK, trialNoticeOf, type TrialNoticeFacts } from "@/lib/chat/trial-notice";
import { ChatHeaderActions } from "@/components/agent/ChatHeaderActions";
import {
  AgentStatusBar,
  getAgentStatusColor,
  getAgentStatusMessage,
  type AgentStatus,
} from "@/components/agent/AgentStatusBar";
import { QuillLogo } from "@/components/ui/QuillLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CanvasLayout } from "@/components/agent/CanvasLayout";
import { PixelSnow } from "@/components/agent/PixelSnow";
import { TaskInput, type Mode } from "@/components/agent/TaskInput";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { AUTO_REPAIRS_MAX, AUTO_RUN_ENABLED, repairsInARow } from "@/lib/builder/auto-run";
import { creationToStart } from "@/lib/builder/creation-stream";
import { createLivePreviews } from "@/lib/builder/live-preview";
import { previewErrorRequest } from "@/lib/builder/preview-error";
import { isGithubPublishingOn } from "@/lib/export/github-publishing";
import { sendAnswerReport } from "@/lib/chat/answer-report";
import { detectBuildIntent } from "@/lib/chat/build-intent";
import { failedCreationType } from "@/lib/chat/failed-creation";
import { isCanvasRenderableContent, isHTMLContent, isReadyForCanvas } from "@/components/agent/canvas-utils";
import {
  buildAssistantFallbackMessage,
  canonicalizeAssistantForDisplay,
  extractTextFromMessageParts,
  getMessageParts,
  hasRenderableAssistantContent,
  normalizeAssistantMessage,
} from "@/lib/ai/assistant-message-utils";
import { getKillerById, type Killer } from "@/lib/ai/killers";
import type { BuilderLocks, BuilderSessionContext, BuilderTarget } from "@/lib/builder/artifacts";
import { DEFAULT_BUILDER_LOCKS, parseBuilderArtifact } from "@/lib/builder/artifacts";
import { chatCreations, versionOfMessage, versionOfText } from "@/lib/builder/creation-versions";
import {
  DEFAULT_USER_PROFILE,
  normalizeUserProfile,
  type UserInstructionProfile,
} from "@/lib/extensions/customization";
import { loadAppSettings, saveAppSettings, type AppSettings } from "@/lib/ui-settings";
import {
  messagesBeforeRegenerate,
  nextSearchOffer,
  regenerateTarget,
  searchOfferForChat,
  shouldOfferWebSearch,
  type PendingSearchOffer,
  type WebSearchQuota,
} from "@/lib/chat/web-search-offer";
import { watchEnd } from "@/lib/mascot/animation";
import { beeMood } from "@/lib/mascot/bee-art";
import { conversationLoadErrorText, hasPendingApproval, showSavedConversation, wasJustApproved, withUnsavedAnswer } from "@/lib/chat/open-conversation";
import { announceSavedChat, showSavedChatOnce } from "@/lib/chat/saved-chat-event";
import { clearOpeningRequest } from "@/lib/chat/opening-request";
import { clearShareRequest } from "@/lib/chat/share-window";
import { NO_TURN, answerEnded, answerStillComing, answerStopped, endOfAnswer, isErrorShown, isWholeAnswer, questionSent, waitLeft } from "@/lib/chat/answer-turn";
import { withBuildStep, type BuildProgress } from "@/lib/chat/build-steps";
import { GUEST_CHAT_TITLE_PREFIX, GUEST_SESSION_KEY, readStoredGuestSession } from "@/lib/chat/guest-session";
import { KEEP_ALIVE_CHUNK } from "@/lib/chat/keep-alive";
import { WebSearchOfferCard } from "@/components/agent/WebSearchOfferCard";
import { CompanyNameCard } from "@/components/agent/CompanyNameCard";
import { holdForName, nameRequestForChat, typedWithNameCard, withCompanyName, type NameRequest } from "@/lib/chat/company-name";
import { getUiVariant, trackUiEvent } from "@/lib/ui-experiments";
import { usePlanText, useSystemText, useT } from "@/components/LocaleProvider";

const ASSISTANT_STREAM_WATCHDOG_MS = 90000;
const HOMEPAGE_FILE_HANDOFF_PREFIX = "quill_home_file_handoff_v1:";
const GITHUB_PULL_HANDOFF_PREFIX = "quill_github_pull_handoff_v1:";
const MESSAGE_WINDOW_SIZE = 40;
const MESSAGE_WINDOW_INCREMENT = 40;

function CanvasLoading() {
  const t = useT();
  return (
    <div className="flex h-full w-full items-center justify-center border-l border-quill-border bg-quill-bg text-sm text-quill-muted">
      {t("Loading canvas...")}
    </div>
  );
}

const CanvasVersionMenu = dynamicImport(() => import("@/components/agent/CanvasVersions").then((mod) => mod.CanvasVersionMenu));
const OldVersionNotice = dynamicImport(() => import("@/components/agent/CanvasVersions").then((mod) => mod.OldVersionNotice));
const CanvasPanel = dynamicImport(() => import("@/components/agent/CanvasPanel").then((mod) => mod.CanvasPanel), {
  loading: CanvasLoading,
});

type StoredGuestSession = {
  chatId: string;
  messages: UIMessage[];
  selectedMode: Mode;
  updatedAt: number;
};

type ImportableMessage = {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  parts?: unknown[];
};

type PersistedMessage = {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  partsJson?: unknown;
};

type UiPersistedMessage = PersistedMessage & {
  role: "user" | "assistant" | "system";
};

type HomepageFileHandoffPayload = {
  name: string;
  type: string;
  lastModified: number;
  dataUrl: string;
};

const subscribeToNothing = () => () => {};

function dataUrlToFile(payload: HomepageFileHandoffPayload): File | null {
  const match = payload.dataUrl.match(/^data:(.*?);base64,(.*)$/);
  if (!match) return null;

  const [, mediaType, base64] = match;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return new File([bytes], payload.name, {
    type: payload.type || mediaType || "application/octet-stream",
    lastModified: payload.lastModified || Date.now(),
  });
}

function toUiMessages(messages: PersistedMessage[]): UIMessage[] {
  return messages
    .filter(
      (message): message is UiPersistedMessage =>
        message.role === "user" || message.role === "assistant" || message.role === "system",
    )
    .map((message) => {
      const uiMessage = {
        id: message.id,
        role: message.role,
        parts:
          Array.isArray(message.partsJson) && message.partsJson.length > 0
            ? (message.partsJson as UIMessage["parts"])
            : ([{ type: "text", text: message.content }] as UIMessage["parts"]),
      } satisfies UIMessage;

      return uiMessage.role === "assistant" ? normalizeAssistantMessage(uiMessage) : uiMessage;
    });
}

function readGuestSession(): StoredGuestSession | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed = readStoredGuestSession() as StoredGuestSession | null;
    if (!parsed) return null;
    const normalizedMessages = parsed.messages
      .map((message) => {
        if (!message || typeof message !== "object") return null;

        const candidate = message as {
          id?: unknown;
          role?: unknown;
          parts?: unknown;
          content?: unknown;
        };

        if (candidate.role !== "user" && candidate.role !== "assistant" && candidate.role !== "system") {
          return null;
        }

        const normalizedMessage = {
          id: typeof candidate.id === "string" && candidate.id.trim().length > 0 ? candidate.id : crypto.randomUUID(),
          role: candidate.role,
          parts: getMessageParts({ parts: candidate.parts, content: candidate.content }),
        } satisfies UIMessage;

        return normalizedMessage.role === "assistant"
          ? normalizeAssistantMessage(normalizedMessage)
          : normalizedMessage;
      })
      .filter((message): message is UIMessage => message !== null);

    return {
      ...parsed,
      messages: normalizedMessages,
    };
  } catch {
    return null;
  }
}

function writeGuestSession(session: StoredGuestSession): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

function clearGuestSession(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(GUEST_SESSION_KEY);
  } catch {
    // Ignore storage failures
  }
}

function toImportableMessages(messages: UIMessage[]): ImportableMessage[] {
  return messages
    .map((message) => {
      const role = (message as { role?: unknown }).role;
      if (role !== "user" && role !== "assistant" && role !== "system" && role !== "tool") {
        return null;
      }

      const normalizedMessage =
        role === "assistant" ? normalizeAssistantMessage(message) : { ...message, parts: getMessageParts(message) };

      const content = extractTextFromMessageParts(normalizedMessage.parts as unknown[]);

      if (!content && normalizedMessage.parts.length === 0) return null;
      return { role, content, parts: normalizedMessage.parts } as ImportableMessage;
    })
    .filter((item): item is ImportableMessage => Boolean(item));
}

// Read URL search params safely on the client
function getSearchParam(key: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(key);
}

function extractMessageText(message: UIMessage): string {
  return extractTextFromMessageParts(getMessageParts(message) as unknown[]);
}

function formatElapsed(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  return `${minutes}m ${seconds}s`;
}

function replaceOrAppendAssistantFallback(prev: UIMessage[], text: string): UIMessage[] {
  const last = prev[prev.length - 1];
  if (last?.role === "assistant") {
    if (hasRenderableAssistantContent(last)) {
      return prev;
    }

    return [...prev.slice(0, -1), buildAssistantFallbackMessage(text, last)];
  }

  return [...prev, buildAssistantFallbackMessage(text)];
}

export default function AgentPage() {
  const t = useT();
  const planText = usePlanText();
  const systemText = useSystemText();
  const router = useRouter();

  // Initialise chatId from URL or generate new
  const [urlChatId] = useState(() => getSearchParam("chat"));
  const [chatId] = useState(() => urlChatId ?? readGuestSession()?.chatId ?? crypto.randomUUID());

  // Active killer agent (from URL ?killer=id)
  const [killer, setKiller] = useState<Killer | null>(null);

  const [agentStatus, setAgentStatus] = useState<AgentStatus>("idle");
  /** A whole answer or an image just arrived: the bee may show itself. Never for a saved one. */
  const [answerArrived, setAnswerArrived] = useState(false);
  /** The text of the last answer that arrived whole, its creation too, since the page was opened. */
  const [newCreation, setNewCreation] = useState<string | null>(null);
  const [livePreviews] = useState(() => createLivePreviews());
  const livePreview = useSyncExternalStore(livePreviews.subscribe, livePreviews.get, livePreviews.get);
  useEffect(() => {
    if (!answerArrived) return;
    const timer = setTimeout(() => setAnswerArrived(false), 3000);
    return () => clearTimeout(timer);
  }, [answerArrived]);
  const [selectedMode, setSelectedMode] = useState<Mode>("auto");
  // Always use 'auto' builder target for no/low-code users
  const builderTarget: BuilderTarget = "auto";
  const setBuilderTarget = () => {};
  const [builderLocks, setBuilderLocks] = useState<BuilderLocks>(DEFAULT_BUILDER_LOCKS);
  const [recentRefinements, setRecentRefinements] = useState<string[]>([]);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);
  const [canPublish, setCanPublish] = useState(false);
  const [canUsePaidModes, setCanUsePaidModes] = useState(false);
  const [planLabel, setPlanLabel] = useState("Free");
  const [emailToConfirm, setEmailToConfirm] = useState<string | null>(null);
  const [trialNotice, setTrialNotice] = useState<TrialNoticeFacts | null>(null);
  const accountRef = useRef<{ userId: string; email: string } | null>(null);
  const [trialDaysLeft, setTrialDaysLeft] = useState<number | null>(null);
  const [webSearchState, setWebSearchState] = useState<"available" | "auth-required" | "coming-soon">("coming-soon");
  const [canvasMode, setCanvasMode] = useState(false);
  const [canvasContent, setCanvasContent] = useState("");
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [activeTaskTitle, setActiveTaskTitle] = useState<string | undefined>(undefined);
  const [statusStepCount, setStatusStepCount] = useState<number | undefined>(undefined);
  const [chatTitle, setChatTitle] = useState("New chat");
  const [isEditingChatTitle, setIsEditingChatTitle] = useState(false);
  const [chatTitleDraft, setChatTitleDraft] = useState("New chat");
  const [isSavingChatTitle, setIsSavingChatTitle] = useState(false);
  const [initialComposerDraft, setInitialComposerDraft] = useState("");
  const [requestedDraft, setRequestedDraft] = useState<{ text: string } | null>(null);
  const [initialHomepageFile, setInitialHomepageFile] = useState<File | null>(null);
  const [streamClockMs, setStreamClockMs] = useState(0);

  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [webSearchQuota, setWebSearchQuota] = useState<WebSearchQuota | null>(null);
  // A research message from a free account waits here for "Search" or "Answer without searching".
  const [pendingSearchOffer, setPendingSearchOffer] = useState<PendingSearchOffer | null>(null);
  const activeSearchOffer = searchOfferForChat(pendingSearchOffer, chatId);
  // The first message of a chat, when it asks for the site of a business, waits here for its name.
  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null);

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [guestImportStatus, setGuestImportStatus] = useState<"idle" | "importing" | "done" | "error">("idle");
  // false on the server and during hydration, true afterwards.
  const isMounted = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
  const [pageError, setPageError] = useState<string | null>(null);
  const [uiSettings, setUiSettings] = useState<AppSettings>(() => loadAppSettings());
  const [historyWindowState, setHistoryWindowState] = useState<{ chatId: string; expandedCount: number }>({
    chatId,
    expandedCount: 0,
  });
  const [statusBarCollapsed, setStatusBarCollapsed] = useState(false);
  const activeKiller = isMounted ? killer : null;

  const artifact = useMemo(() => parseBuilderArtifact(canvasContent), [canvasContent]);
  const hasFiles = artifact?.type === "react-app" || artifact?.type === "nextjs-bundle";
  useEffect(() => {
    if (!isAuthenticated || !hasFiles) return;
    let cancelled = false;
    void isGithubPublishingOn().then((isOn) => {
      if (!cancelled) setCanPublish(isOn);
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, hasFiles]);
  // builderTarget is always 'auto', so only check for HTML content
  const canUsePageRefineActions = isHTMLContent(canvasContent);

  const allowedModes: Mode[] = canUsePaidModes ? ["auto", "fast", "thinking", "advanced"] : ["auto", "fast"];
  const isTrialPlan = planLabel.toLowerCase().startsWith("trial") || trialDaysLeft !== null;

  const bottomRef = useRef<HTMLDivElement>(null);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const [atEnd, setAtEnd] = useState(true);
  const [canvasExpanded, setCanvasExpanded] = useState(false);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const isScrollingRef = useRef(false);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRequestRef = useRef<number | null>(null);
  const streamStartRef = useRef<number | null>(null);
  const guestSessionRestoredRef = useRef(false);
  const guestSessionImportTriedRef = useRef(false);
  const answerTurnRef = useRef(NO_TURN);
  const chatTitleInputRef = useRef<HTMLInputElement>(null);
  /** True when the sidebar already lists this chat: it was opened from there, or added since. */
  const savedChatShownRef = useRef(urlChatId !== null);
  const historyExpansionScrollRef = useRef<{ previousScrollHeight: number; previousScrollTop: number } | null>(null);
  const streamTelemetryRef = useRef<{
    startedAt: number | null;
    firstAssistantAt: number | null;
    firstRenderableAt: number | null;
  }>({
    startedAt: null,
    firstAssistantAt: null,
    firstRenderableAt: null,
  });

  // Refs for transport (stable, avoid re-creating)
  const modeRef = useRef<Mode>(selectedMode);
  const builderTargetRef = useRef<BuilderTarget>(builderTarget);
  const builderLocksRef = useRef<BuilderLocks>(builderLocks);
  const builderSessionRef = useRef<BuilderSessionContext>({});
  const killerRef = useRef<string | null>(killer?.id ?? null);
  const userProfileRef = useRef<UserInstructionProfile>(DEFAULT_USER_PROFILE);
  const webSearchRef = useRef(webSearchEnabled);
  useEffect(() => {
    modeRef.current = selectedMode;
  }, [selectedMode]);
  useEffect(() => {
    builderTargetRef.current = builderTarget;
  }, [builderTarget]);
  useEffect(() => {
    builderLocksRef.current = builderLocks;
  }, [builderLocks]);
  useEffect(() => {
    webSearchRef.current = webSearchEnabled;
  }, [webSearchEnabled]);
  useEffect(() => {
    killerRef.current = killer?.id ?? null;
  }, [killer]);

  useEffect(() => {
    const id = getSearchParam("killer");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the killer id comes from the URL, which is only read after mount (SSR-safe)
    setKiller(id ? (getKillerById(id) ?? null) : null);
  }, []);

  useEffect(() => {
    const handoffId = getSearchParam("hf");
    if (!handoffId) return;

    const q = getSearchParam("q");
    if (q) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration of the composer from the homepage handoff (URL + sessionStorage)
      setInitialComposerDraft(q);
    }

    try {
      const raw = sessionStorage.getItem(`${HOMEPAGE_FILE_HANDOFF_PREFIX}${handoffId}`);
      if (!raw) return;

      const parsed = JSON.parse(raw) as HomepageFileHandoffPayload;
      if (!parsed?.name || !parsed?.dataUrl) return;

      const file = dataUrlToFile(parsed);
      if (file) {
        setInitialHomepageFile(file);
      }
    } catch {
      // Ignore malformed handoff payloads.
    } finally {
      sessionStorage.removeItem(`${HOMEPAGE_FILE_HANDOFF_PREFIX}${handoffId}`);
    }
  }, []);

  // GitHub repo pull handoff (Track C.3 PR 3, ROADMAP.md). Settings page's
  // GithubRepoPicker writes a FileBundleArtifact-shaped payload to
  // sessionStorage under a one-time key, then navigates here with ?ghp=<id>.
  // Mirrors the homepage-file handoff pattern immediately above -- same
  // one-shot sessionStorage handoff, same cleanup-in-finally discipline.
  useEffect(() => {
    const pullHandoffId = getSearchParam("ghp");
    if (!pullHandoffId) return;

    try {
      const raw = sessionStorage.getItem(`${GITHUB_PULL_HANDOFF_PREFIX}${pullHandoffId}`);
      if (!raw) return;

      const artifact = JSON.parse(raw) as Record<string, unknown>;
      if (!artifact || typeof artifact !== "object") return;

      const wrapped = `<quill-artifact>\n${JSON.stringify(artifact)}\n</quill-artifact>`;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration of the canvas from the GitHub pull handoff (URL + sessionStorage)
      setCanvasContent(wrapped);
      setCanvasMode(true);
    } catch {
      // Ignore malformed handoff payloads.
    } finally {
      sessionStorage.removeItem(`${GITHUB_PULL_HANDOFF_PREFIX}${pullHandoffId}`);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedTitle = localStorage.getItem(`${GUEST_CHAT_TITLE_PREFIX}${chatId}`);
    if (savedTitle && savedTitle.trim()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- guest chat title lives in localStorage, readable only after mount
      setChatTitle(savedTitle.trim());
      setChatTitleDraft(savedTitle.trim());
    }
  }, [chatId]);

  useEffect(() => {
    if (!isEditingChatTitle) return;
    chatTitleInputRef.current?.focus();
    chatTitleInputRef.current?.select();
  }, [isEditingChatTitle]);

  // Pre-fill composer from ?draft= param without auto-sending (used by QuillClaw shortcuts)
  useEffect(() => {
    const draft = getSearchParam("draft");
    if (!draft) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration of the composer from the ?draft= URL param
    setInitialComposerDraft(draft);
  }, []);

  // Load persistent user customization profile from settings storage.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const loaded = loadAppSettings();
      userProfileRef.current = normalizeUserProfile(loaded.instructionProfile);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- settings live in localStorage, readable only after mount (SSR-safe)
      setUiSettings(loaded);

      const variant = getUiVariant();
      const raw = localStorage.getItem("quill-settings");
      const parsed = raw ? (JSON.parse(raw) as Partial<AppSettings>) : null;
      const hasConversationLayout = parsed && typeof parsed.conversationLayout === "string";
      if (!hasConversationLayout && variant === "workspace-default") {
        const next = { ...loaded, conversationLayout: "workspace" as const };
        saveAppSettings(next);
        setUiSettings(next);
      }

      trackUiEvent("agent_page_open", {
        conversationLayout: loaded.conversationLayout,
        focusMode: loaded.focusMode,
      });
    } catch {
      userProfileRef.current = DEFAULT_USER_PROFILE;
    }
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== "quill-settings") return;
      const loaded = loadAppSettings();
      setUiSettings(loaded);
      userProfileRef.current = normalizeUserProfile(loaded.instructionProfile);
    };

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    builderSessionRef.current = {
      lastArtifactType: artifact?.type,
      lastArtifactTitle: artifact?.title,
      recentRefinements,
    };
  }, [artifact, recentRefinements]);

  const transport = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- the refs are read inside prepareSendMessagesRequest when a message is sent, never during render
      new DefaultChatTransport({
        api: "/api/chat",
        prepareSendMessagesRequest: ({ body, id, messages }) => ({
          body: buildAgentChatRequestBody(
            { body, id, messages },
            {
              mode: modeRef.current,
              builderTarget: builderTargetRef.current,
              builderLocks: builderLocksRef.current,
              builderSession: builderSessionRef.current,
              userCustomization: userProfileRef.current,
              webSearchButtonOn: webSearchRef.current,
              killerId: killerRef.current,
            },
          ),
        }),
      }),
    [],
  );

  const [buildProgress, setBuildProgress] = useState<BuildProgress | null>(null);
  const { messages, sendMessage, status, setMessages, stop, addToolApprovalResponse } = useChat({
    transport,
    id: chatId,
    // Once every approval request of the last answer has a response, the turn goes on.
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onData: (part: { type: string; data?: unknown }) => {
      const now = Date.now();
      setBuildProgress((progress) => withBuildStep(progress, part, now));
      if (part.type === TRIAL_PRO_USED_CHUNK.type && accountRef.current) setTrialNotice({ kind: "pro-used", ...accountRef.current });
      if (part.type === KEEP_ALIVE_CHUNK.type) answerTurnRef.current = answerStillComing(answerTurnRef.current, now);
    },
    onError: (error: unknown) => {
      setBuildProgress(null);
      // Approval answers the server did not act on become denied calls, so the chat is not stuck.
      setMessages((prev: UIMessage[]) => denyUnfinishedApprovals(prev));
      streamTelemetryRef.current = {
        startedAt: null,
        firstAssistantAt: null,
        firstRenderableAt: null,
      };
      const errorShown = isErrorShown(answerTurnRef.current);
      answerTurnRef.current = NO_TURN;
      if (!errorShown) {
        setAgentStatus("idle");
        return;
      }

      const message = error instanceof Error ? error.message.toLowerCase() : "";
      const isAbort = message.includes("aborted") || message.includes("aborterror") || message.includes("networkerror");

      if (isAbort) {
        setMessages((prev: UIMessage[]) => {
          const last = prev[prev.length - 1];
          if (hasRenderableAssistantContent(last)) return prev;

          return replaceOrAppendAssistantFallback(prev, "Request interrupted before completion. Please retry.");
        });
        setAgentStatus("idle");
        return;
      }

      const userFacingError =
        error instanceof Error && error.message.trim().length > 0
          ? chatErrorText(error.message)
          : "The assistant ran into an error before completing the response.";

      setPageError(userFacingError);

      setMessages((prev: UIMessage[]) => {
        const last = prev[prev.length - 1];
        const shouldAppend = !hasRenderableAssistantContent(last);
        if (!shouldAppend) return prev;

        return replaceOrAppendAssistantFallback(prev, `I hit an error while responding: ${userFacingError}`);
      });
      setAgentStatus("error");
    },
    // The server ends every answer with a finish reason. Without one the connection was cut
    // (network, server time limit): what was received must not look like a whole answer. An
    // error the server sent itself came with its own text.
    onFinish: (({ message, isAbort, isError, isDisconnect, finishReason }) => {
      const isWhole = isWholeAnswer({ isAbort, isError, isDisconnect, finishReason }, message);
      setBuildProgress(null);
      setAnswerArrived(isWhole);
      setNewCreation(creationToStart(extractMessageText(message), isWhole));
      if (isAbort || finishReason !== undefined || (isError && !isDisconnect)) return;
      if (!hasRenderableAssistantContent(message)) return;
      setMessages((prev: UIMessage[]) => markInterrupted(prev, message.id));
    }) satisfies ChatOnFinishCallback<UIMessage>,
  });

  // After a build that failed, "it is blank" is about that build: the server applies the same rule.
  // Read once the answer has ended, not at each piece of it.
  const settledMessages = status === "streaming" ? null : messages;
  const openArtifactType = useMemo(
    () =>
      artifact?.type ??
      (settledMessages
        ? failedCreationType(settledMessages.map((message) => ({ role: message.role, content: extractMessageText(message) })))
        : undefined),
    [artifact, settledMessages],
  );
  // The builder works on the last creation of the chat: an older one, opened again, gets no "fix" button.
  const isLastCreationOpen = useMemo(() => {
    if (!settledMessages || !canvasContent) return false;
    const last = settledMessages.findLast((message) => message.role === "assistant" && isCanvasRenderableContent(extractMessageText(message)));
    return last !== undefined && extractMessageText(last) === canvasContent;
  }, [settledMessages, canvasContent]);
  const creations = useMemo(
    () => chatCreations(status === "streaming" ? messages.slice(0, -1) : messages, extractMessageText),
    [messages, status],
  );
  const openVersion = useMemo(() => versionOfText(creations, canvasContent), [creations, canvasContent]);
  const displayMessages = useMemo(
    () =>
      messages
        .filter((message) => (message as { role?: string }).role !== "tool")
        .map((message, index, all) =>
          message.role === "assistant"
            ? canonicalizeAssistantForDisplay(message, {
                // The reply being streamed may have no text yet (the page builder sends its text
                // only at the end): keep it as is, the bubble shows a pending state for it.
                streaming: (status === "streaming" || status === "submitted") && index === all.length - 1,
              })
            : { ...message, parts: getMessageParts(message) },
        ),
    [messages, status],
  );
  const expandedHistoryCount = historyWindowState.chatId === chatId ? historyWindowState.expandedCount : 0;
  const visibleMessageCount = Math.min(displayMessages.length, MESSAGE_WINDOW_SIZE + expandedHistoryCount);
  const hiddenMessageCount = Math.max(0, displayMessages.length - visibleMessageCount);
  const visibleMessages = useMemo(
    () => (hiddenMessageCount > 0 ? displayMessages.slice(hiddenMessageCount) : displayMessages),
    [displayMessages, hiddenMessageCount],
  );
  const lastAssistantMessageId = useMemo(() => {
    const lastAssistant = [...displayMessages].reverse().find((message) => message.role === "assistant");
    return lastAssistant?.id ?? null;
  }, [displayMessages]);
  const hasActiveAssistantMessage = Boolean(
    messages[messages.length - 1] && messages[messages.length - 1]?.role === "assistant",
  );
  const isLoading = status === "streaming" || status === "submitted";
  const repairs = useMemo(
    () => repairsInARow((settledMessages ?? []).map((message) => ({ role: message.role, content: extractMessageText(message) }))),
    [settledMessages],
  );
  // Only what was just written: an older chat, opened again, starts nothing.
  const canAutoRun =
    AUTO_RUN_ENABLED && canUsePaidModes && isLastCreationOpen && !isLoading && !isGeneratingImage && newCreation === canvasContent && repairs <= AUTO_REPAIRS_MAX;
  const activeToolNames = useMemo(() => {
    const latestAssistant = [...displayMessages].reverse().find((message) => message.role === "assistant");
    if (!latestAssistant) return [] as string[];

    const parts = getMessageParts(latestAssistant);
    const names: string[] = [];
    for (const part of parts) {
      const candidate = part as Record<string, unknown>;
      const type = typeof candidate.type === "string" ? candidate.type : "";
      const isToolPart = type === "dynamic-tool" || type.startsWith("tool-");
      if (!isToolPart) continue;

      const state = typeof candidate.state === "string" ? candidate.state.trim().toLowerCase() : "";
      const isActive = state === "input-streaming" || state === "input-available" || state === "call";
      if (!isActive) continue;

      const rawName = typeof candidate.toolName === "string" ? candidate.toolName : type.replace(/^tool-/, "");
      const label = rawName.trim();
      if (!label || names.includes(label)) continue;
      names.push(label);
    }

    return names;
  }, [displayMessages]);

  useEffect(() => {
    const pendingExpansion = historyExpansionScrollRef.current;
    if (!pendingExpansion) return;

    const container = messagesContainerRef.current;
    if (!container) return;

    const frame = requestAnimationFrame(() => {
      const nextScrollHeight = container.scrollHeight;
      const scrollDelta = nextScrollHeight - pendingExpansion.previousScrollHeight;
      container.scrollTop = pendingExpansion.previousScrollTop + scrollDelta;
      historyExpansionScrollRef.current = null;
    });

    return () => cancelAnimationFrame(frame);
  }, [visibleMessages]);

  const sendMessageTracked = useCallback(
    (payload: { text: string; files?: FileList | FileUIPart[] }, options?: { webSearch?: boolean; autoRepair?: boolean }) => {
      setPageError(null);
      setAnswerArrived(false);
      livePreviews.stop();
      answerTurnRef.current = questionSent(Date.now());
      streamTelemetryRef.current = {
        startedAt: performance.now(),
        firstAssistantAt: null,
        firstRenderableAt: null,
      };
      const body = {
        ...(options?.webSearch ? { webSearch: true } : {}),
        ...(options?.autoRepair ? { autoRepair: true } : {}),
      };
      sendMessage(payload, Object.keys(body).length > 0 ? { body } : undefined);
    },
    [sendMessage, livePreviews],
  );

  useEffect(() => {
    if (answerTurnRef.current.waitingSince === null) return;

    let timer = 0;
    const check = () => {
      const left = waitLeft(answerTurnRef.current, Date.now(), ASSISTANT_STREAM_WATCHDOG_MS);
      if (left === null) return;
      if (left > 0) {
        timer = window.setTimeout(check, left);
        return;
      }

      answerTurnRef.current = answerStopped();
      stop();

      setMessages((prev: UIMessage[]) => {
        const tail = prev[prev.length - 1];
        if (tail?.role === "assistant" && hasRenderableAssistantContent(tail)) return prev;

        return replaceOrAppendAssistantFallback(
          prev,
          "The answer did not reach your browser. Please retry, or reload the page.",
        );
      });
      setAgentStatus("error");
    };
    timer = window.setTimeout(check, ASSISTANT_STREAM_WATCHDOG_MS);

    return () => window.clearTimeout(timer);
  }, [messages, setMessages, status, stop]);

  // True when the message waits for the "Search the web?" card instead of being sent now.
  const offerWebSearchFor = useCallback(
    (text: string, options?: { regenerateFromMessageId?: string }): boolean => {
      const offer = shouldOfferWebSearch({
        text,
        signedIn: isAuthenticated,
        searchAvailable: webSearchState === "available",
        paid: canUsePaidModes,
        webSearchOn: webSearchEnabled,
        buildRequest: builderTarget !== "auto" || detectBuildIntent(text, openArtifactType),
        quota: webSearchQuota,
      });
      if (offer) {
        setPendingSearchOffer((current) =>
          nextSearchOffer(current, {
            type: "hold",
            text,
            chatId,
            regenerateFromMessageId: options?.regenerateFromMessageId,
          }),
        );
      }
      return offer;
    },
    [isAuthenticated, webSearchState, canUsePaidModes, webSearchEnabled, builderTarget, openArtifactType, webSearchQuota, chatId],
  );

  const activeNameRequest = nameRequestForChat(nameRequest, chatId, messages.length);

  // True when the message waits for the "What is your company's name?" card instead of being sent now.
  const askCompanyNameFor = useCallback(
    (text: string, hasFiles = false): boolean => {
      const held = holdForName({
        text,
        chatId,
        messageCount: messages.length,
        hasAgent: Boolean(activeKiller),
        hasFiles,
        aboutUser: userProfileRef.current.additionalInstructions,
      });
      if (held) setNameRequest(held);
      return held !== null;
    },
    [messages.length, activeKiller, chatId],
  );

  // Auto-send task from ?q= query param (e.g. from homepage hero input)
  const heroTaskFiredRef = useRef(false);
  useEffect(() => {
    if (heroTaskFiredRef.current) return;
    // Wait for the account, so a research starter from a free account gets the search card.
    if (!authResolved) return;
    if (getSearchParam("hf")) return;
    if (getSearchParam("draft")) return;
    const q = getSearchParam("q");
    if (!q) return;
    heroTaskFiredRef.current = true;
    // Small delay so useChat transport is initialised
    setTimeout(() => {
      if (offerWebSearchFor(q) || askCompanyNameFor(q)) return;
      setAgentStatus("thinking");
      sendMessageTracked({ text: q });
    }, 120);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authResolved]);

  // After each answer, re-read the searches left today (a search may have used one).
  const previousStatusRef = useRef(status);
  useEffect(() => {
    const finished = previousStatusRef.current !== "ready" && status === "ready";
    previousStatusRef.current = status;
    if (!finished || !isAuthenticated || webSearchState !== "available") return;
    let cancelled = false;
    fetch("/api/me/entitlements", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { webSearchQuota?: WebSearchQuota | null } | null) => {
        if (!cancelled && data) setWebSearchQuota(data.webSearchQuota ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [status, isAuthenticated, webSearchState]);

  // Resolve client entitlements to gate mode options for guest/free users.
  useEffect(() => {
    const loadEntitlements = async () => {
      try {
        const res = await fetch("/api/me/entitlements", { cache: "no-store" });
        if (!res.ok) {
          setIsAuthenticated(false);
          setCanUsePaidModes(false);
          setPlanLabel("Free");
          setTrialDaysLeft(null);
          setWebSearchState("coming-soon");
          if (res.status >= 500) {
            setPageError(
              "Could not verify your account status. Paid features may be shown conservatively until retry.",
            );
          }
          return;
        }
        const data = (await res.json()) as {
          authenticated?: boolean;
          canUsePaidModes?: boolean;
          planLabel?: string;
          trialDaysLeft?: number;
          trialEndsAt?: string;
          trialEnded?: boolean;
          trialUsed?: boolean;
          userId?: string;
          email?: string;
          confirmEmail?: boolean;
          webSearchState?: "available" | "auth-required" | "coming-soon";
          webSearchQuota?: WebSearchQuota | null;
        };
        setIsAuthenticated(Boolean(data.authenticated));
        setCanUsePaidModes(Boolean(data.canUsePaidModes));
        setPlanLabel(data.planLabel ?? (data.canUsePaidModes ? "Paid access" : "Free"));
        setTrialDaysLeft(typeof data.trialDaysLeft === "number" ? data.trialDaysLeft : null);
        setEmailToConfirm(data.confirmEmail && data.email ? data.email : null);
        accountRef.current = data.userId ? { userId: data.userId, email: data.email ?? "" } : null;
        setTrialNotice(trialNoticeOf(data));
        setWebSearchState(data.webSearchState ?? "coming-soon");
        setWebSearchQuota(data.webSearchQuota ?? null);
      } catch {
        setIsAuthenticated(false);
        setCanUsePaidModes(false);
        setPlanLabel("Free");
        setTrialDaysLeft(null);
        setWebSearchState("coming-soon");
        setPageError("Could not verify your account status. Check your connection and try again.");
      } finally {
        setAuthResolved(true);
      }
    };

    void loadEntitlements();
  }, []);

  // Restore one active guest session on first load.
  useEffect(() => {
    if (!authResolved || isAuthenticated || guestSessionRestoredRef.current) return;
    guestSessionRestoredRef.current = true;

    const stored = readGuestSession();
    if (!stored || stored.messages.length === 0) return;
    if (messages.length > 0) return;

    setMessages(stored.messages);
    if (stored.selectedMode === "fast" || stored.selectedMode === "auto") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore of the guest session saved in localStorage
      setSelectedMode(stored.selectedMode);
    }
  }, [authResolved, isAuthenticated, messages.length, setMessages]);

  // Load persisted user chat when opening /agent?chat=<id> from history.
  useEffect(() => {
    if (!authResolved || !isAuthenticated || !urlChatId) return;
    if (messages.length > 0) return;

    let cancelled = false;

    const loadChat = async () => {
      try {
        const response = await fetch(`/api/chats/${chatId}`, { cache: "no-store" });
        if (!response.ok) {
          if (!cancelled) {
            setPageError(conversationLoadErrorText(response.status));
          }
          return;
        }

        const payload = (await response.json()) as { messages?: PersistedMessage[]; chat?: { title?: string } };
        if (cancelled || !Array.isArray(payload.messages) || payload.messages.length === 0) return;

        setPageError(null);
        if (typeof payload.chat?.title === "string" && payload.chat.title.trim()) {
          setChatTitle(payload.chat.title.trim());
          setChatTitleDraft(payload.chat.title.trim());
        }
        setMessages(toUiMessages(payload.messages));
      } catch {
        if (!cancelled) {
          setPageError("Failed to load this conversation. Check your connection and try again.");
        }
      }
    };

    void loadChat();

    return () => {
      cancelled = true;
    };
  }, [authResolved, isAuthenticated, urlChatId, chatId, messages.length, setMessages]);

  // Before the chat is shared: the screen shows what is saved, which is what the link will show.
  const reloadConversation = async () => {
    // Neither is saved yet: reloading would take it off the screen.
    if (isGeneratingImage || hasPendingApproval(messages)) throw new Error("The conversation is not ready");
    return showSavedConversation<PersistedMessage>(chatId, {
      clearError: () => setPageError(null),
      setTitle: (title) => {
        setChatTitle(title);
        setChatTitleDraft(title);
      },
      setMessages: (saved) => setMessages((prev: UIMessage[]) => withUnsavedAnswer(toUiMessages(saved), prev)),
    });
  };

  // Persist exactly one active guest conversation locally.
  useEffect(() => {
    if (!authResolved) return;

    if (isAuthenticated) return;

    writeGuestSession({
      chatId,
      messages: displayMessages,
      selectedMode,
      updatedAt: Date.now(),
    });
  }, [authResolved, isAuthenticated, chatId, displayMessages, selectedMode]);

  // One-time migration: import guest conversation into user history after login.
  useEffect(() => {
    if (!authResolved || !isAuthenticated || guestSessionImportTriedRef.current) return;
    guestSessionImportTriedRef.current = true;

    const stored = readGuestSession();
    if (!stored || stored.messages.length === 0) {
      clearGuestSession();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time guest-session import once sign-in is resolved
      setGuestImportStatus("done");
      return;
    }

    const importableMessages = toImportableMessages(stored.messages);
    if (importableMessages.length === 0) {
      clearGuestSession();
      setGuestImportStatus("done");
      return;
    }

    const runImport = async () => {
      setGuestImportStatus("importing");
      try {
        const response = await fetch("/api/chats/import-guest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId: stored.chatId,
            messages: importableMessages,
          }),
        });

        if (!response.ok) throw new Error("Guest import failed");

        const data = (await response.json().catch(() => null)) as { chatId?: string } | null;

        clearGuestSession();
        setGuestImportStatus("done");

        if (data?.chatId && data.chatId !== chatId) {
          const url = new URL(window.location.href);
          url.searchParams.set("chat", data.chatId);
          url.searchParams.delete("q");
          window.location.href = url.toString();
        }
      } catch {
        // Keep local session if import fails so user does not lose conversation.
        setGuestImportStatus("error");
        setPageError("We could not import your guest conversation after sign-in. Your local copy is still intact.");
      }
    };

    void runImport();
  }, [authResolved, isAuthenticated, chatId]);

  useEffect(() => {
    // Auto stays allowed: for an account without paid access the server always resolves it to fast.
    if (!canUsePaidModes && selectedMode !== "fast" && selectedMode !== "auto") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- keeps a non-paid account on the fast mode (paid-plan gate)
      setSelectedMode("fast");
    }
  }, [canUsePaidModes, selectedMode]);

  // The server saves a new chat, with its title, before the first answer starts. The header and the
  // sidebar then show it: neither reads the list again on its own.
  const showSavedChat = useCallback(async () => {
    const updateTitle = (update: (shown: string) => string) => {
      setChatTitle(update);
      setChatTitleDraft(update);
    };
    await showSavedChatOnce(chatId, savedChatShownRef, { isAuthenticated, updateTitle });
  }, [chatId, isAuthenticated]);

  useEffect(() => {
    if (status === "streaming") void showSavedChat();
  }, [status, showSavedChat]);

  // Sync URL with chatId once first message is sent
  useEffect(() => {
    if (messages.length > 0 && typeof window !== "undefined") {
      const url = new URL(window.location.href);
      let shouldReplace = false;
      if (!url.searchParams.has("chat")) {
        url.searchParams.set("chat", chatId);
        if (killer) url.searchParams.set("killer", killer.id);
        shouldReplace = true;
      }
      if (clearOpeningRequest(url)) shouldReplace = true;
      if (clearShareRequest(url)) shouldReplace = true;
      if (shouldReplace) {
        window.history.replaceState({}, "", url.toString());
      }
    }
  }, [messages.length, chatId, killer]);

  // Sync status bar
  useEffect(() => {
    const timer = setTimeout(() => {
      if (status === "streaming" || status === "submitted") {
        if (status === "submitted") {
          setAgentStatus("thinking");
          setStatusStepCount(1);
        } else {
          setAgentStatus("running");
          setStatusStepCount(2);
        }
      } else if (status === "ready" && messages.length > 0) {
        const last = messages[messages.length - 1];

        const outcome = endOfAnswer(
          answerTurnRef.current,
          last && { role: last.role, hasContent: hasRenderableAssistantContent(last) },
        );
        answerTurnRef.current = answerEnded(answerTurnRef.current);

        if (outcome === "say-not-received") {
          setMessages((prev: UIMessage[]) => {
            const tail = prev[prev.length - 1];
            if (tail?.role === "assistant" && hasRenderableAssistantContent(tail)) return prev;

            return replaceOrAppendAssistantFallback(
              prev,
              "The answer did not reach your browser. Please retry, or reload the page.",
            );
          });
        }

        if (outcome === "remove-empty-answer" || outcome === "say-not-completed") {
          setMessages((prev: UIMessage[]) => {
            const tail = prev[prev.length - 1];
            if (!tail || tail.role !== "assistant" || hasRenderableAssistantContent(tail)) {
              return prev;
            }
            if (outcome === "remove-empty-answer") return prev.slice(0, -1);

            return replaceOrAppendAssistantFallback(
              prev,
              "I could not complete that response. Please retry, or switch to a different mode.",
            );
          });
        }

        setAgentStatus("done");
        setStatusStepCount(3);

        const telemetry = streamTelemetryRef.current;
        if (telemetry.startedAt !== null) {
          const now = performance.now();
          const firstAssistantMs =
            telemetry.firstAssistantAt !== null ? Math.round(telemetry.firstAssistantAt - telemetry.startedAt) : null;
          const firstRenderableMs =
            telemetry.firstRenderableAt !== null ? Math.round(telemetry.firstRenderableAt - telemetry.startedAt) : null;
          const totalMs = Math.round(now - telemetry.startedAt);

          console.info(
            "[chat.telemetry]",
            JSON.stringify({
              event: "chat_stream_complete",
              firstAssistantMs,
              firstRenderableMs,
              totalMs,
              messageCount: messages.length,
            }),
          );
          streamTelemetryRef.current = {
            startedAt: null,
            firstAssistantAt: null,
            firstRenderableAt: null,
          };
        }

        const resetTimer = setTimeout(() => {
          setAgentStatus("idle");
          setStatusStepCount(undefined);
        }, 3000);
        return () => clearTimeout(resetTimer);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [status, messages, setMessages]);

  useEffect(() => {
    const telemetry = streamTelemetryRef.current;
    if (telemetry.startedAt === null) return;

    const lastAssistant = [...displayMessages].reverse().find((message) => message.role === "assistant");
    if (!lastAssistant) return;

    if (telemetry.firstAssistantAt === null) {
      telemetry.firstAssistantAt = performance.now();
    }

    if (telemetry.firstRenderableAt === null && hasRenderableAssistantContent(lastAssistant)) {
      telemetry.firstRenderableAt = performance.now();
    }
  }, [displayMessages]);

  /** The user picked what the Canvas shows. */
  const isPickedRef = useRef(false);
  // Update canvas content; auto-open for renderable artifacts/pages. Any other answer stays in the chat.
  useEffect(() => {
    const lastAssistantWithText = [...messages]
      .reverse()
      .find((m) => m.role === "assistant" && extractMessageText(m).length > 0);

    if (!lastAssistantWithText) return;

    const text = extractMessageText(lastAssistantWithText);
    // The Canvas changes once, when the creation is whole: until then it keeps what it shows.
    if (isReadyForCanvas(text, isLoading)) {
      // Back from a version that the user had opened: its preview leaves with it.
      if (isPickedRef.current) livePreviews.open(text);
      isPickedRef.current = false;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors the streamed assistant text into the canvas panel
      setCanvasContent(text);
      if (uiSettings.autoOpenCanvas) setCanvasMode(true);
    }
  }, [messages, isLoading, uiSettings.autoOpenCanvas, livePreviews]);

  const handleMessagesScroll = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 80;
    setAwayFromLatest(distanceFromBottom > 240);
  }, []);

  useEffect(() => {
    const list = messagesContainerRef.current;
    const content = bottomRef.current?.parentElement;
    return list && content ? watchEnd(list, content, setAtEnd) : undefined;
  }, []);

  const handleJumpToLatest = useCallback(() => {
    shouldAutoScrollRef.current = true;
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  const handleLoadOlderMessages = useCallback(() => {
    const container = messagesContainerRef.current;
    if (container) {
      historyExpansionScrollRef.current = {
        previousScrollHeight: container.scrollHeight,
        previousScrollTop: container.scrollTop,
      };
    }

    setHistoryWindowState((current) => ({
      chatId,
      expandedCount:
        current.chatId === chatId ? current.expandedCount + MESSAGE_WINDOW_INCREMENT : MESSAGE_WINDOW_INCREMENT,
    }));
  }, [chatId]);

  // Auto-scroll with RAF+timeout debounce — prevents scroll conflicts while streaming
  // and respects the user's read position when they scroll up.
  useEffect(() => {
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    if (scrollRequestRef.current) cancelAnimationFrame(scrollRequestRef.current);

    const lastMessage = displayMessages[displayMessages.length - 1];
    const forceStickToBottom = Boolean(isLoading) || lastMessage?.role === "user";
    if (!forceStickToBottom && !shouldAutoScrollRef.current) return;
    if (isScrollingRef.current) return;

    const behavior: ScrollBehavior = forceStickToBottom ? "smooth" : "auto";
    scrollRequestRef.current = requestAnimationFrame(() => {
      scrollTimeoutRef.current = setTimeout(() => {
        isScrollingRef.current = true;
        bottomRef.current?.scrollIntoView({ behavior });
        setTimeout(
          () => {
            isScrollingRef.current = false;
          },
          behavior === "smooth" ? 300 : 50,
        );
      }, 16);
    });
  }, [displayMessages, isLoading]);

  // Live elapsed timer — 100ms tick while a stream is active.
  useEffect(() => {
    if (!isLoading) return;

    if (streamStartRef.current === null) streamStartRef.current = Date.now();
    const interval = setInterval(() => {
      setStreamClockMs(Date.now() - (streamStartRef.current ?? Date.now()));
    }, 100);
    return () => {
      clearInterval(interval);
      streamStartRef.current = null;
      setStreamClockMs(0);
    };
  }, [isLoading]);

  useEffect(() => {
    if (canvasMode && mobileSidebarOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the mobile sidebar must close whenever the canvas opens
      setMobileSidebarOpen(false);
    }
  }, [canvasMode, mobileSidebarOpen]);

  // One path for every message the composer sends, including the one held by the
  // "Search the web?" card: draft review, canvas mode and composer_send stay in step.
  const dispatchSend = useCallback(
    (text: string, files?: FileList, options?: { webSearch?: boolean; autoRepair?: boolean }) => {
      if (!options?.autoRepair) {
        trackUiEvent("composer_send", {
          hasFiles: Boolean(files && files.length > 0),
          mode: selectedMode,
          builderTarget,
        });
      }
      // Any message sent closes the card, so it never holds a question the chat has moved past.
      setPendingSearchOffer((current) => nextSearchOffer(current, { type: "send" }));
      setNameRequest(null);
      // The answer must be seen.
      setCanvasExpanded(false);
      setActiveTaskTitle(text.trim().slice(0, 80) || t("Task"));
      setStatusStepCount(1);
      const shouldUseCanvas = builderTarget !== "auto" || detectBuildIntent(text, openArtifactType);
      if (!shouldUseCanvas) {
        setCanvasMode(false);
      }

      setAgentStatus("thinking");
      if (files && files.length > 0) {
        sendMessageTracked({ text, files }, options);
      } else {
        sendMessageTracked({ text }, options);
      }
    },
    [sendMessageTracked, builderTarget, openArtifactType, selectedMode, t],
  );

  const handleSend = useCallback(
    (typed: string, files?: FileList) => {
      const hasFiles = Boolean(files && files.length > 0);
      let text = typed;
      if (activeNameRequest) {
        const step = typedWithNameCard(activeNameRequest.text, typed, hasFiles);
        if (step.type === "fill") {
          setNameRequest({ ...activeNameRequest, name: step.name });
          return;
        }
        if (step.draft) setRequestedDraft({ text: step.draft });
        setNameRequest(null);
        if (step.type === "cancel") return;
        text = step.text;
      }
      if (text === typed && ((!hasFiles && offerWebSearchFor(text)) || askCompanyNameFor(text, hasFiles))) return;
      dispatchSend(text, files);
    },
    [dispatchSend, offerWebSearchFor, askCompanyNameFor, activeNameRequest],
  );

  const answerCompanyName = useCallback(
    (name: string | null) => {
      if (!activeNameRequest) return;
      trackUiEvent("company_name", { given: name !== null });
      dispatchSend(name === null ? activeNameRequest.text : withCompanyName(activeNameRequest.text, name, t));
    },
    [activeNameRequest, dispatchSend, t],
  );

  // The request goes back to the composer, so that the user does not lose it.
  const cancelNameRequest = useCallback(() => {
    if (!activeNameRequest) return;
    setNameRequest(null);
    setRequestedDraft({ text: activeNameRequest.text });
  }, [activeNameRequest]);

  const handleFixPreviewError = useCallback(
    (error: string) => dispatchSend(previewErrorRequest(t("Fix this preview error:"), error)),
    [dispatchSend, t],
  );

  const handleAutoRepair = useCallback(
    (error: string) => dispatchSend(previewErrorRequest(t("Fix this preview error:"), error), undefined, { autoRepair: true }),
    [dispatchSend, t],
  );

  useEffect(() => {
    livePreviews.update({
      content: canvasContent,
      chatId,
      files: artifact?.type === "nextjs-bundle" ? artifact.payload.files : null,
      isCanvasOpen: canvasMode,
      isWorking: isLoading || isGeneratingImage,
      canAutoRun,
      repair: repairs < AUTO_REPAIRS_MAX ? handleAutoRepair : undefined,
    });
  }, [livePreviews, canvasContent, chatId, artifact, canvasMode, isLoading, isGeneratingImage, canAutoRun, repairs, handleAutoRepair]);
  useEffect(() => {
    window.addEventListener("pagehide", livePreviews.close);
    return () => {
      window.removeEventListener("pagehide", livePreviews.close);
      livePreviews.close();
    };
  }, [livePreviews]);

  const answerSearchOffer = useCallback(
    (search: boolean) => {
      const offer = activeSearchOffer;
      if (!offer) return;
      setPendingSearchOffer((current) => nextSearchOffer(current, { type: "answer" }));
      if (offer.regenerateFromMessageId) {
        const fromId = offer.regenerateFromMessageId;
        setMessages((prev: UIMessage[]) => messagesBeforeRegenerate(prev, fromId));
      }
      trackUiEvent("web_search_offer", { accepted: search });
      dispatchSend(offer.text, undefined, { webSearch: search });
    },
    [activeSearchOffer, dispatchSend, setMessages],
  );

  const handleQuickPageRefine = useCallback(
    (label: string, instruction: string) => {
      setRecentRefinements((prev) => {
        const next = [label, ...prev.filter((item) => item !== label)];
        return next.slice(0, 5);
      });
      setActiveTaskTitle(label);
      setStatusStepCount(1);
      setAgentStatus("thinking");
      sendMessageTracked({
        text: [
          "Refine the current page artifact.",
          `Instruction: ${instruction}`,
          "Keep the existing structure unless needed.",
          "Return only an updated artifact block.",
        ].join("\n"),
      });
    },
    [sendMessageTracked],
  );

  const toggleBuilderLock = useCallback((lock: keyof BuilderLocks) => {
    setBuilderLocks((prev) => ({
      ...prev,
      [lock]: !prev[lock],
    }));
  }, []);

  const creationsRef = useRef(creations);
  useEffect(() => {
    creationsRef.current = creations;
  }, [creations]);
  const openCreation = useCallback(
    (content: string) => {
      isPickedRef.current = true;
      livePreviews.open(content);
      setCanvasContent(content);
    },
    [livePreviews],
  );
  const handleOpenCanvasFromMessage = useCallback(
    (content: string, messageId: string) => {
      const place = versionOfMessage(creationsRef.current, messageId);
      // The whole answer, as when the Canvas opens by itself: the version is found by its text.
      openCreation(place?.creation.versions[place.number - 1].text ?? content);
      setCanvasMode(true);
    },
    [openCreation],
  );

  const pageRefineActions = [
    {
      id: "premium",
      label: "More premium",
      instruction: "Increase visual polish with stronger hierarchy and refined spacing.",
    },
    {
      id: "mobile",
      label: "Improve mobile",
      instruction: "Optimize spacing, typography, and tap targets for small screens.",
    },
    {
      id: "cta",
      label: "Stronger CTA",
      instruction: "Make the primary call-to-action clearer and more conversion-focused.",
    },
    {
      id: "motion",
      label: "Softer motion",
      instruction: "Reduce motion intensity and keep only subtle, meaningful transitions.",
    },
  ] as const;

  const sectionRefineActions = [
    { id: "hero", label: "Regenerate hero", section: "hero" },
    { id: "pricing", label: "Regenerate pricing", section: "pricing" },
    { id: "testimonials", label: "Regenerate testimonials", section: "testimonials" },
  ] as const;

  const handleSectionRegenerate = useCallback(
    (section: "hero" | "pricing" | "testimonials") => {
      setRecentRefinements((prev) => {
        const label = `Regenerated ${section}`;
        const next = [label, ...prev.filter((item) => item !== label)];
        return next.slice(0, 5);
      });
      setActiveTaskTitle(`Regenerate ${section}`);
      setStatusStepCount(1);
      setAgentStatus("thinking");
      sendMessageTracked({
        text: [
          "Refine the current page artifact.",
          `Regenerate only the ${section} section with a stronger variant.`,
          `Target exactly section markers id='${section}' and data-quill-section='${section}'.`,
          "If markers are missing, add them and regenerate only that section.",
          "Keep all other sections visually and structurally unchanged.",
          "Return only an updated artifact block.",
        ].join("\n"),
      });
    },
    [sendMessageTracked],
  );

  const handleGenerateImage = useCallback(
    async (prompt: string) => {
      trackUiEvent("composer_generate_image", { promptLength: prompt.length });
      setPageError(null);
      setAnswerArrived(false);
      setIsGeneratingImage(true);
      livePreviews.stop();
      setNameRequest(null);
      setActiveTaskTitle(prompt.trim().slice(0, 80) || t("Generate image"));
      setStatusStepCount(1);
      setAgentStatus("thinking");

      setMessages((msgs: UIMessage[]) => [
        ...msgs,
        {
          id: crypto.randomUUID(),
          role: "user" as const,
          parts: [{ type: "text" as const, text: prompt }],
          metadata: {},
        },
      ]);

      try {
        const data = await requestGeneratedImage({ prompt, chatId });

        setMessages((msgs: UIMessage[]) => [
          ...msgs,
          {
            id: crypto.randomUUID(),
            role: "assistant" as const,
            parts: [{ type: "text" as const, text: data.text }],
            metadata: {},
          },
        ]);
        if (data.warning) setPageError(data.warning);
        void showSavedChat();
        setAnswerArrived(true);
        setAgentStatus("done");
        setTimeout(() => setAgentStatus("idle"), 3000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : IMAGE_FAILED_TEXT;
        setPageError(msg);
        setMessages((msgs: UIMessage[]) => [
          ...msgs,
          {
            id: crypto.randomUUID(),
            role: "assistant" as const,
            parts: [{ type: "text" as const, text: msg }],
            metadata: {},
          },
        ]);
        setAgentStatus("error");
        setTimeout(() => setAgentStatus("idle"), 3000);
      } finally {
        setIsGeneratingImage(false);
        // After the composer has emptied itself, which it does when the image is there.
        if (activeNameRequest) setTimeout(() => setRequestedDraft({ text: activeNameRequest.text }), 0);
      }
    },
    [activeNameRequest, chatId, livePreviews, setMessages, showSavedChat, t],
  );

  // handleStarterPrompt is not used anymore since builderTarget is always 'auto'.

  const saveChatTitle = useCallback(async () => {
    const nextTitle = chatTitleToSave({ draft: chatTitleDraft, current: chatTitle, shownUnnamed: t(UNNAMED_CHAT_TITLE) });

    if (nextTitle === null) {
      setChatTitleDraft(chatTitle);
      setIsEditingChatTitle(false);
      return;
    }

    if (!isAuthenticated) {
      setChatTitle(nextTitle);
      setChatTitleDraft(nextTitle);
      setIsEditingChatTitle(false);
      if (typeof window !== "undefined") {
        localStorage.setItem(`${GUEST_CHAT_TITLE_PREFIX}${chatId}`, nextTitle);
      }
      return;
    }

    setIsSavingChatTitle(true);
    try {
      const response = await fetch(`/api/chats/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: nextTitle }),
      });

      if (!response.ok) {
        throw new Error("Failed to save title");
      }

      setChatTitle(nextTitle);
      setChatTitleDraft(nextTitle);
      announceSavedChat({ id: chatId, title: nextTitle });
      setPageError(null);
    } catch {
      setPageError("Could not update chat title. Please try again.");
      setChatTitleDraft(chatTitle);
    } finally {
      setIsSavingChatTitle(false);
      setIsEditingChatTitle(false);
    }
  }, [chatId, chatTitle, chatTitleDraft, isAuthenticated, t]);

  const handleRegenerate = useCallback(() => {
    if (isLoading) return;
    const target = regenerateTarget(messages, (msg) => extractTextFromMessageParts(getMessageParts(msg) as unknown[]));
    if (!target) return;
    // Same path as a new message: a research question asks again before searching, and
    // the search choice of the previous answer is never reused. The history is cut only
    // when the card is answered, so typing something else keeps the last answer.
    // Like a new message, one with files is sent without the card, and with its files.
    const payload = regeneratePayload(messages, target);
    if (!payload.files && offerWebSearchFor(target.text, { regenerateFromMessageId: target.messageId })) return;
    setMessages(target.keep);
    sendMessageTracked(payload);
  }, [messages, setMessages, sendMessageTracked, offerWebSearchFor, isLoading]);

  const handleContinue = useCallback(() => {
    if (isLoading) return;
    sendMessageTracked({ text: CONTINUE_PROMPT });
  }, [isLoading, sendMessageTracked]);

  // A saved chat that is still loading is not a new one.
  const isHome = isMounted && !urlChatId && displayMessages.length === 0;
  const hasCanvasContent = canvasContent.trim().length > 0;
  const mobileWorkspaceView: "menu" | "chat" | "canvas" = mobileSidebarOpen ? "menu" : canvasMode ? "canvas" : "chat";
  const sidebarFallback = <div className="h-full w-full bg-quill-bg" aria-hidden="true" />;

  const handleOpenMobileMenu = useCallback(() => {
    setCanvasMode(false);
    setMobileSidebarOpen(true);
  }, []);

  const handleShowMobileChat = useCallback(() => {
    setMobileSidebarOpen(false);
    setCanvasMode(false);
  }, []);

  const handleShowMobileCanvas = useCallback(() => {
    if (!hasCanvasContent) return;
    setMobileSidebarOpen(false);
    setCanvasMode(true);
  }, [hasCanvasContent]);

  const shownChatTitle = chatTitle === UNNAMED_CHAT_TITLE ? t(UNNAMED_CHAT_TITLE) : chatTitle;
  const olderMessageCount = Math.min(MESSAGE_WINDOW_INCREMENT, hiddenMessageCount);

  return (
    <div className="agent-screen relative flex h-screen bg-quill-bg overflow-hidden">
      {!uiSettings.focusMode && <DesktopSidebar />}

      {/* Mobile backdrop */}
      {mobileSidebarOpen && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/60" onClick={() => setMobileSidebarOpen(false)} />
      )}

      {/* Mobile: fixed full-screen sidebar drawer */}
      <div
        className="md:hidden fixed inset-y-0 left-0 z-50 w-[min(85vw,20rem)] max-w-[20rem] transition-transform duration-300 ease-out"
        style={{ transform: mobileSidebarOpen ? "translateX(0)" : "translateX(-100%)" }}
      >
        <Suspense fallback={sidebarFallback}>
          <Sidebar onClose={() => setMobileSidebarOpen(false)} />
        </Suspense>
      </div>

      {/* ── Main content ─────────────────────────────────────────────── */}
      <div className="relative flex flex-col flex-1 min-w-0">
        {isHome && uiSettings.showMascot && !canvasMode && <PixelSnow />}
        {/* Header */}
        <header
          className={`relative flex items-center gap-2 border-b border-quill-border bg-quill-bg shrink-0 ${uiSettings.focusMode ? "px-2 py-2 md:px-3" : "px-3 py-2 md:gap-3 md:px-4 md:py-3"}`}
        >
          {/* Hamburger: mobile drawer toggle */}
          <Button
            onClick={() => {
              if (canvasMode) {
                setCanvasMode(false);
                return;
              }
              setMobileSidebarOpen((v) => !v);
            }}
            variant="ghost"
            size="sm"
            className="icon-btn md:hidden h-auto rounded-lg p-1.5 text-quill-muted transition-all hover:bg-quill-surface-2 hover:text-quill-text"
            aria-label={t("Toggle sidebar")}
          >
            <Bars3Icon className="h-4.25 w-4.25" aria-hidden="true" />
          </Button>

          <div className="hidden md:flex min-w-0 flex-1 items-center gap-2 px-2">
            {isEditingChatTitle ? (
              <Input
                ref={chatTitleInputRef}
                value={chatTitleDraft}
                onChange={(e) => setChatTitleDraft(e.target.value)}
                onBlur={() => {
                  void saveChatTitle();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveChatTitle();
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setChatTitleDraft(chatTitle);
                    setIsEditingChatTitle(false);
                  }
                }}
                className="h-8 max-w-md border-quill-border bg-quill-surface text-sm"
                disabled={isSavingChatTitle}
              />
            ) : (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setChatTitleDraft(shownChatTitle);
                  setIsEditingChatTitle(true);
                }}
                className="group h-8 max-w-md justify-start gap-1.5 rounded-lg px-2 text-sm font-semibold text-quill-text hover:bg-quill-surface-2"
              >
                <span className="truncate">{shownChatTitle}</span>
                <PencilSquareIcon
                  className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100"
                  aria-hidden="true"
                />
              </Button>
            )}
            {isSavingChatTitle && <span className="text-[10px] text-quill-muted">{t("Saving...")}</span>}
            {isTrialPlan && (
              <span className="shrink-0 rounded-full border border-quill-border-2 px-2.5 py-1 text-[11px] text-quill-muted">
                {trialDaysLeft !== null ? t("Trial: {days}d left", { days: Math.max(0, trialDaysLeft) }) : planText(planLabel)}
              </span>
            )}
          </div>

          {/* Mobile-only: chat title, cut before the buttons */}
          {chatTitle && (
            <span className="min-w-0 flex-1 truncate px-2 text-center text-xs text-quill-muted md:hidden">
              {shownChatTitle}
            </span>
          )}

          <ChatHeaderActions
            sidebarShown={!uiSettings.focusMode}
            account={!authResolved ? "loading" : isAuthenticated ? "signed-in" : "guest"}
            sharedChatId={isAuthenticated ? chatId : null}
            shareButtonShown={messages.length > 0}
            reloadConversation={reloadConversation}
          />
        </header>

        {emailToConfirm && <ConfirmEmailNotice email={emailToConfirm} className="mx-3 mt-3 md:mx-6" />}
        {isAuthenticated && trialNotice && <TrialNotice key={trialNotice.kind} {...trialNotice} className="mx-3 mt-3 md:mx-6" />}

        {/* Mobile tab bar removed: only hamburger menu remains for navigation. */}

        {uiSettings.statusSurface === "hybrid" &&
          (agentStatus !== "idle" || Boolean(activeTaskTitle) || statusStepCount !== undefined) && (
            <>
              <div className="md:hidden border-b border-quill-border bg-quill-bg">
                {/* Mobile: Collapsible status bar header */}
                <button
                  onClick={() => setStatusBarCollapsed(!statusBarCollapsed)}
                  type="button"
                  className="w-full px-3 py-2 flex items-center justify-between hover:bg-quill-surface transition-colors text-[11px] font-medium text-quill-muted"
                  aria-label={statusBarCollapsed ? t("Show status") : t("Hide status")}
                >
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        agentStatus === "running" || agentStatus === "thinking" ? "animate-pulse" : ""
                      }`}
                      style={{ background: getAgentStatusColor(agentStatus) }}
                    />
                    {t("Agent {status}", { status: t(getAgentStatusMessage(agentStatus)) })}
                  </span>
                  <svg
                    className={`w-3.5 h-3.5 transition-transform ${statusBarCollapsed ? "" : "rotate-180"}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M19 14l-7-7m0 0L5 14m7-7v12"
                    />
                  </svg>
                </button>

                {/* Mobile: Expanded status details */}
                {!statusBarCollapsed && (
                  <div className="px-3 py-2 border-t border-quill-border bg-quill-surface text-[10px] text-quill-muted space-y-1">
                    {activeTaskTitle && <div className="truncate">{t("Task: {task}", { task: activeTaskTitle })}</div>}
                    {statusStepCount !== undefined && (
                      <div>
                        {t("Progress: {step}", { step: `${statusStepCount}/3` })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="hidden md:block">
                <AgentStatusBar
                  status={agentStatus}
                  taskTitle={activeTaskTitle}
                  stepCount={statusStepCount}
                  totalSteps={statusStepCount !== undefined ? 3 : undefined}
                />
              </div>
            </>
          )}

        {/* Content */}
        <CanvasLayout
          messagesRef={messagesContainerRef}
          onMessagesScroll={handleMessagesScroll}
          messagesClassName={`px-3 md:px-6 py-3 md:py-4 ${isHome ? "relative" : ""}`}
          messages={
            <>
              {isHome && <ChatHomeTitle agent={activeKiller} />}

              <div
                className={`mx-auto w-full max-w-170 ${uiSettings.compactMessages ? "space-y-3" : "space-y-3 md:space-y-6"}`}
              >
                {hiddenMessageCount > 0 && (
                  <div className="flex justify-center pb-1">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleLoadOlderMessages}
                      className="h-auto rounded-full border-quill-border bg-quill-surface px-3 py-1.5 text-[11px] text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text"
                    >
                      {t(olderMessageCount === 1 ? "Show {n} older message" : "Show {n} older messages", {
                        n: olderMessageCount,
                      })}
                      <span className="ml-1 text-[10px] text-quill-muted/70">{t("({n} hidden)", { n: hiddenMessageCount })}</span>
                    </Button>
                  </div>
                )}

                {visibleMessages.map((msg: UIMessage) => {
                  const isLastAssistant = msg.role === "assistant" && msg.id === lastAssistantMessageId;
                  const place = msg.role === "assistant" ? versionOfMessage(creations, msg.id) : null;
                  return (
                    <RealMessageBubble
                      key={msg.id}
                      message={msg}
                      onOpenCanvasFromMessage={handleOpenCanvasFromMessage}
                      version={place && place.creation.versions.length > 1 ? place.number : undefined}
                      isOldVersion={place ? !place.isLatest : undefined}
                      onRegenerate={isLastAssistant && !isLoading ? handleRegenerate : undefined}
                      onContinue={isLastAssistant && !isLoading ? handleContinue : undefined}
                      layoutMode={uiSettings.conversationLayout}
                      showAssistantAvatar={uiSettings.showAssistantAvatar}
                      assistantBubbles={uiSettings.assistantBubbles}
                      contextualActions={uiSettings.contextualActions}
                      compact={uiSettings.compactMessages}
                      isStreaming={Boolean(isLoading && isLastAssistant)}
                      buildProgress={isLoading && isLastAssistant ? buildProgress : null}
                      onToolApprovalResponse={isLastAssistant && !isLoading ? addToolApprovalResponse : undefined}
                      onReport={sendAnswerReport}
                      signedIn={isAuthenticated}
                    />
                  );
                })}

                {isLoading && !isGeneratingImage && (!hasActiveAssistantMessage || activeToolNames.length > 0) && (
                  <div className="flex items-start gap-3 animate-fade-in">
                    <div className="w-7 h-7 rounded-full bg-quill-surface border border-quill-border flex items-center justify-center shrink-0 mt-0.5">
                      <QuillLogo size={16} />
                    </div>
                    <div className="rounded-2xl rounded-tl-sm bg-quill-surface border border-quill-border px-4 py-3 flex flex-col gap-2">
                      <div className="flex items-center gap-2">
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            className="w-1.5 h-1.5 rounded-full bg-quill-accent animate-typing-dot"
                            style={{ animationDelay: `${i * 0.15}s` }}
                          />
                        ))}
                        <span className="text-xs text-quill-muted">
                          {activeToolNames.length > 0
                            ? t(activeToolNames.length > 1 ? "Running {n} tools..." : "Running {n} tool...", {
                                n: activeToolNames.length,
                              })
                            : hasActiveAssistantMessage
                              ? t("Streaming response...")
                              : t("Thinking...")}
                        </span>
                        {streamClockMs > 500 && (
                          <span className="text-[10px] text-quill-muted/60 ml-1">{formatElapsed(streamClockMs)}</span>
                        )}
                      </div>
                      {activeToolNames.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {activeToolNames.slice(0, 3).map((name) => (
                            <span
                              key={name}
                              className="rounded-full border border-quill-glow-22 bg-quill-glow-10 px-2 py-0.5 text-[10px] text-quill-accent-2"
                            >
                              {name}
                            </span>
                          ))}
                          {activeToolNames.length > 3 && (
                            <span className="text-[10px] text-quill-muted">{t("+{n} more", { n: activeToolNames.length - 3 })}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {isGeneratingImage && (
                  <div className="flex items-start gap-3 animate-fade-in">
                    <div className="w-7 h-7 rounded-full bg-quill-surface border border-quill-border flex items-center justify-center shrink-0 mt-0.5">
                      <QuillLogo size={16} />
                    </div>
                    <div className="rounded-2xl rounded-tl-sm bg-quill-surface border border-quill-glow-22 px-4 py-3 flex items-center gap-2">
                      <ArrowPathIcon className="h-3.25 w-3.25 animate-spin text-quill-accent-2" aria-hidden="true" />
                      <span className="text-xs text-quill-accent-2">{t("Generating image...")}</span>
                    </div>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            </>
          }
          composer={
            /* Safe-area bottom padding: .agent-composer-shell in globals.css, or the tab bar below when it shows. */
            <div className="agent-composer-shell shrink-0 px-3 md:px-6 pb-4 md:pb-5 max-md:[@media(min-height:501px)]:pb-2.5! pt-1.5 md:pt-2 bg-quill-bg">
              <div className="mx-auto max-w-170">
                {pageError && (
                  <div className="mb-3 flex items-start justify-between gap-3 rounded-xl border border-quill-glow-22 bg-quill-glow-10 px-3.5 py-2.5 animate-fade-in">
                    <div className="flex items-start gap-2.5">
                      <ExclamationCircleIcon
                        className="h-3.5 w-3.5 shrink-0 mt-0.5 text-quill-accent-2"
                        aria-hidden="true"
                      />
                      <p className="text-[12px] leading-relaxed text-quill-accent-2">{systemText(pageError)}</p>
                    </div>
                    <Button
                      type="button"
                      onClick={() => setPageError(null)}
                      variant="outline"
                      className="h-auto shrink-0 rounded-lg border-quill-glow-22 px-2 py-1 text-[11px] text-quill-accent-2 hover:bg-quill-glow-10"
                    >
                      {t("Dismiss")}
                    </Button>
                  </div>
                )}
                {activeSearchOffer && (
                  <div className="mb-2">
                    <WebSearchOfferCard
                      question={activeSearchOffer.text}
                      quota={webSearchQuota}
                      onSearch={() => answerSearchOffer(true)}
                      onSkip={() => answerSearchOffer(false)}
                    />
                  </div>
                )}
                {activeNameRequest && (
                  <div className="mb-2">
                    <CompanyNameCard
                      key={`${activeNameRequest.text}\n${activeNameRequest.name ?? ""}`}
                      request={activeNameRequest.text}
                      initialName={activeNameRequest.name}
                      onName={answerCompanyName}
                      onSkip={() => answerCompanyName(null)}
                      onCancel={cancelNameRequest}
                    />
                  </div>
                )}
                <TaskInput
                  onSend={handleSend}
                  onStop={() => {
                    answerTurnRef.current = answerStopped();
                    streamTelemetryRef.current = {
                      startedAt: null,
                      firstAssistantAt: null,
                      firstRenderableAt: null,
                    };
                    stop();
                    setAgentStatus("idle");
                  }}
                  onGenerateImage={handleGenerateImage}
                  mode={selectedMode}
                  onModeChange={setSelectedMode}
                  webSearchEnabled={webSearchEnabled}
                  onWebSearchToggle={() => setWebSearchEnabled((v) => !v)}
                  showWebSearch
                  webSearchState={webSearchState}
                  webSearchQuota={isAuthenticated ? webSearchQuota : null}
                  webSearchCanUpgrade={!canUsePaidModes}
                  allowedModes={allowedModes}
                  showLockedModes
                  canGenerateImage={isAuthenticated}
                  disabled={isLoading}
                  isGeneratingImage={isGeneratingImage}
                  isWorking={isLoading || isGeneratingImage}
                  placeholder={activeKiller ? t("Ask {name}...", { name: activeKiller.name }) : t("Ask Nirlo")}
                  initialDraft={initialComposerDraft}
                  requestedDraft={requestedDraft}
                  initialAttachedFile={initialHomepageFile}
                  sendOnEnter={uiSettings.sendOnEnter}
                  mascot={{
                    mood: beeMood({
                      waitsForApproval: !isLoading && hasPendingApproval(messages),
                      approved: wasJustApproved(messages),
                      working: isLoading || isGeneratingImage,
                      ended: answerArrived,
                    }),
                    // The Canvas needs the height.
                    enabled: uiSettings.showMascot && !canvasMode,
                    // Before the page is ready it keeps the room for the bee, as an empty chat does.
                    home: isHome || !isMounted,
                    // At the end of an answer the right side is empty: its buttons are on the left. A question is on the right.
                    clear: atEnd && displayMessages.at(-1)?.role !== "user" && !pageError && !activeSearchOffer && !activeNameRequest,
                  }}
                />

                {/* All quick actions, templates, and chips removed per user request. Only the main task input remains visible. */}
              </div>
            </div>
          }
          home={isHome && !activeKiller && !activeNameRequest ? <ChatHomeSuggestions onPick={(text) => setRequestedDraft({ text })} /> : null}
          onJumpToLatest={awayFromLatest && !isHome ? handleJumpToLatest : undefined}
          canvasExpanded={canvasExpanded}
          canvas={
            canvasMode ? (
              <CanvasPanel
                content={canvasContent}
                chatId={chatId}
                versionMenu={openVersion && <CanvasVersionMenu creations={creations} open={openVersion} onOpen={openCreation} />}
                versionNotice={openVersion && <OldVersionNotice creations={creations} open={openVersion} onOpen={openCreation} />}
                onClose={() => {
                  setCanvasMode(false);
                  setCanvasExpanded(false);
                }}
                expanded={canvasExpanded}
                onToggleExpanded={() => setCanvasExpanded((value) => !value)}
                isWorking={isLoading}
                onFixError={isLastCreationOpen && !isLoading ? handleFixPreviewError : undefined}
                canPublish={isAuthenticated && canPublish}
                livePreview={livePreview}
                onStartLivePreview={() => void livePreviews.start()}
                onDismissLivePreview={livePreviews.dismiss}
              />
            ) : null
          }
        />
        <MobileTabBar />
      </div>
    </div>
  );
}
