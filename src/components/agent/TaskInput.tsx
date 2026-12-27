"use client";

import { useState, useRef, useEffect, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowPathIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  GlobeAltIcon,
  PaperClipIcon,
  PhotoIcon,
  PlusIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { StopIcon } from "@heroicons/react/20/solid";
import { NirloBee } from "@/components/agent/NirloBee";
import { ATTACHMENT_ACCEPT, attachmentProblem } from "@/lib/chat/attachment-types";
import { fillDraft } from "@/lib/chat/home-draft";
import { formatSearchesLeft, WEB_SEARCH_OFFER_TEXT, type WebSearchQuota } from "@/lib/chat/web-search-offer";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAndroidApp } from "@/components/AndroidApp";
import { useLocale, useT } from "@/components/LocaleProvider";
import { sitePath } from "@/lib/i18n/site-path";
import type { Message } from "@/lib/i18n/translate";

export type Mode = "auto" | "fast" | "thinking" | "advanced";

type WebSearchState = "available" | "auth-required" | "coming-soon";

interface TaskInputProps {
  onSend: (message: string, files?: FileList) => void;
  onStop?: () => void;
  onGenerateImage?: (prompt: string) => Promise<void>;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  webSearchEnabled: boolean;
  onWebSearchToggle: () => void;
  showWebSearch?: boolean;
  webSearchState?: WebSearchState;
  /** Searches left today (signed-in accounts). Null or absent: no count shown. */
  webSearchQuota?: WebSearchQuota | null;
  /** Show an upgrade link when no searches are left (free accounts). */
  webSearchCanUpgrade?: boolean;
  allowedModes?: Mode[];
  showLockedModes?: boolean;
  canGenerateImage?: boolean;
  disabled?: boolean;
  isGeneratingImage?: boolean;
  isWorking?: boolean;
  placeholder?: string;
  initialDraft?: string;
  /** A suggestion to put in the box, before what the user typed. A new object each time, so the same one can be asked for again. */
  requestedDraft?: { text: string } | null;
  initialAttachedFile?: File | null;
  sendOnEnter?: boolean;
  /** What the bee on the box does; left out, there is no bee. */
  mascot?: Omit<ComponentProps<typeof NirloBee>, "draft">;
}

export const MODES: { id: Mode; label: Message; desc: Message }[] = [
  { id: "auto", label: "Auto", desc: "Picks Fast, Think or Pro for each message" },
  { id: "fast", label: "Fast", desc: "Fastest responses, lighter reasoning" },
  { id: "thinking", label: "Think", desc: "Slower, deeper reasoning for tougher tasks" },
  { id: "advanced", label: "Pro", desc: "Highest quality, best for complex work" },
];

const MENU_ITEM_CLASS = "cursor-pointer items-start gap-3 px-3 py-2.5 text-sm";

/** Web search cannot be turned on when it is not configured or when today's searches are used up. */
export function isWebSearchLocked(input: { state?: WebSearchState; remaining?: number; enabled: boolean }): boolean {
  if (input.state === "coming-soon") return true;
  return !input.enabled && input.remaining !== undefined && input.remaining <= 0;
}

/** Nothing to send, or a file that Nirlo cannot read. */
export function isSendBlocked(input: { text: string; disabled?: boolean; files: readonly File[] }): boolean {
  return !input.text.trim() || Boolean(input.disabled) || attachmentProblem(input.files) !== null;
}

export function TaskInput({
  onSend,
  onStop,
  onGenerateImage,
  mode,
  onModeChange,
  webSearchEnabled,
  onWebSearchToggle,
  showWebSearch,
  webSearchState,
  webSearchQuota,
  webSearchCanUpgrade,
  allowedModes,
  showLockedModes,
  canGenerateImage,
  disabled,
  isGeneratingImage,
  isWorking,
  placeholder,
  initialDraft,
  requestedDraft,
  initialAttachedFile,
  sendOnEnter = true,
  mascot,
}: TaskInputProps) {
  const t = useT();
  const inAndroidApp = useAndroidApp();
  const locale = useLocale();
  const router = useRouter();
  const [value, setValue] = useState("");
  const [imageMode, setImageMode] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<FileList | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const initialDraftHydratedRef = useRef(false);
  const initialFileHydratedRef = useRef(false);
  const isComposingRef = useRef(false);
  const lastRequestedRef = useRef<string | null>(null);

  const toFileList = (files: File[]): FileList => {
    const dt = new DataTransfer();
    for (const file of files) {
      dt.items.add(file);
    }
    return dt.files;
  };

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 160)}px`;
    }
  }, [value]);

  useEffect(() => {
    if (initialDraftHydratedRef.current) return;
    if (!initialDraft || initialDraft.trim().length === 0) return;
    initialDraftHydratedRef.current = true;
    // One-time hydration from parent handoff props after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValue(initialDraft.trim());
  }, [initialDraft]);

  useEffect(() => {
    if (!requestedDraft) return;
    const previous = lastRequestedRef.current;
    lastRequestedRef.current = requestedDraft.text;
    setValue((current) => fillDraft(current, previous, requestedDraft.text));
    textareaRef.current?.focus();
  }, [requestedDraft]);

  useEffect(() => {
    if (initialFileHydratedRef.current) return;
    if (!initialAttachedFile) return;
    initialFileHydratedRef.current = true;
    // One-time hydration from parent handoff props after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAttachedFiles(toFileList([initialAttachedFile]));
  }, [initialAttachedFile]);

  const isDisabled = disabled || isGeneratingImage;
  const searchesLeftLabel = formatSearchesLeft(webSearchQuota ?? null, t);
  const searchesExhausted = Boolean(webSearchQuota && webSearchQuota.remaining <= 0);
  const webSearchLocked = isWebSearchLocked({
    state: webSearchState,
    remaining: webSearchQuota?.remaining,
    enabled: webSearchEnabled,
  });

  const files = attachedFiles ? Array.from(attachedFiles) : [];
  const fileProblem = attachmentProblem(files);
  const sendBlocked = isSendBlocked({ text: value, disabled: isDisabled, files });

  const handleSend = async () => {
    const trimmed = value.trim();
    if (sendBlocked) return;

    if (imageMode && onGenerateImage) {
      await onGenerateImage(trimmed);
      setValue("");
      setImageMode(false);
    } else {
      onSend(trimmed, attachedFiles ?? undefined);
      setValue("");
      setAttachedFiles(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (sendOnEnter && e.key === "Enter" && !e.shiftKey) {
      // Guard against IME composition (CJK keyboards confirm via Enter)
      if (e.nativeEvent.isComposing || isComposingRef.current || e.keyCode === 229) return;
      e.preventDefault();
      handleSend();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setAttachedFiles(e.target.files);
    }
  };

  const removeFile = (index: number) => {
    if (!attachedFiles) return;
    const dt = new DataTransfer();
    Array.from(attachedFiles).forEach((f, i) => {
      if (i !== index) dt.items.add(f);
    });
    setAttachedFiles(dt.files.length > 0 ? dt.files : null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const toggleWebSearch = () => {
    if (webSearchState === "auth-required") router.push("/login?callbackUrl=%2Fagent");
    else if (webSearchState === "available") onWebSearchToggle();
  };

  const toggleImageMode = () => {
    if (canGenerateImage === false) {
      router.push("/login?callbackUrl=%2Fagent");
      return;
    }
    setImageMode((on) => !on);
    setAttachedFiles(null);
  };

  const currentPlaceholder = imageMode ? t("Describe the image to generate...") : (placeholder ?? t("Ask Nirlo"));
  const enabledModes = new Set(allowedModes ?? MODES.map((m) => m.id));
  const visibleModes = showLockedModes ? MODES : MODES.filter((m) => enabledModes.has(m.id));
  const currentModeLabel = t(MODES.find((m) => m.id === mode)?.label ?? "Auto");
  const showWorkingGlow = Boolean(isWorking) || Boolean(isGeneratingImage);
  const webSearchDetail =
    webSearchState === "auth-required"
      ? t("Sign in to use web search")
      : webSearchState === "coming-soon"
        ? t("Coming soon")
        : searchesExhausted
          ? t(WEB_SEARCH_OFFER_TEXT.noneLeft)
          : searchesLeftLabel;

  const box = (
    <div
      className={`rounded-2xl border border-quill-border-2 bg-quill-surface transition-colors focus-within:border-quill-muted ${
        showWorkingGlow ? "composer-working-glow" : ""
      }`}
    >
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-3 pt-3">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="flex max-w-full items-center gap-1.5 rounded-lg bg-quill-surface-2 py-1 pl-2.5 pr-1 text-xs text-quill-text"
            >
              <PaperClipIcon className="h-3.5 w-3.5 shrink-0 text-quill-muted" aria-hidden="true" />
              <span className="max-w-48 truncate">{file.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => removeFile(index)}
                aria-label={t("Remove {file}", { file: file.name })}
                className="h-6 w-6 rounded-md text-quill-muted hover:text-quill-text"
              >
                <XMarkIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p role="alert" className="px-4 text-xs text-quill-accent-2 wrap-anywhere not-empty:pt-2">
        {fileProblem ? t(fileProblem.text, fileProblem.values) : null}
      </p>

      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false;
        }}
        onKeyDown={handleKeyDown}
        disabled={isDisabled}
        placeholder={currentPlaceholder}
        aria-label={currentPlaceholder}
        rows={1}
        className="block min-h-12 w-full resize-none bg-transparent px-4 pb-1 pt-3.5 text-[15px] leading-relaxed text-quill-text outline-none pointer-coarse:text-base placeholder:text-quill-muted"
        style={{ maxHeight: "160px" }}
      />

      <div className="flex items-center gap-1.5 px-2.5 pb-2.5">
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={handleFileChange}
          multiple
          accept={ATTACHMENT_ACCEPT}
        />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={isDisabled}
              aria-label={t("Add a file, web search or image")}
              title={t("Add a file, web search or image")}
              className="h-10 w-10 shrink-0 rounded-xl text-quill-text hover:bg-quill-surface-2"
            >
              <PlusIcon className="h-5 w-5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-72 border-quill-border bg-quill-surface">
            <DropdownMenuItem onClick={() => fileInputRef.current?.click()} className={MENU_ITEM_CLASS}>
              <PaperClipIcon className="mt-0.5 h-4.5 w-4.5 shrink-0 text-quill-muted" aria-hidden="true" />
              {t("Attach file")}
            </DropdownMenuItem>
            {showWebSearch && (
              <DropdownMenuItem disabled={webSearchLocked} onClick={toggleWebSearch} className={MENU_ITEM_CLASS}>
                <GlobeAltIcon className="mt-0.5 h-4.5 w-4.5 shrink-0 text-quill-muted" aria-hidden="true" />
                <span className="flex flex-1 flex-col">
                  {t("Search the web")}
                  {webSearchDetail && <span className="text-xs text-quill-muted">{webSearchDetail}</span>}
                </span>
                {webSearchEnabled && <CheckIcon className="mt-0.5 h-4 w-4 shrink-0" aria-label={t("On")} />}
              </DropdownMenuItem>
            )}
            {onGenerateImage && (
              <DropdownMenuItem onClick={toggleImageMode} className={MENU_ITEM_CLASS}>
                <PhotoIcon className="mt-0.5 h-4.5 w-4.5 shrink-0 text-quill-muted" aria-hidden="true" />
                <span className="flex flex-1 flex-col">
                  {t("Generate an image")}
                  {canGenerateImage === false && (
                    <span className="text-xs text-quill-muted">{t("Sign in to generate images")}</span>
                  )}
                </span>
                {imageMode && <CheckIcon className="mt-0.5 h-4 w-4 shrink-0" aria-label={t("On")} />}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {webSearchEnabled && (
            <ActiveOption label={t("Web search")} offLabel={t("Disable web search")} onOff={onWebSearchToggle} disabled={isDisabled} />
          )}
          {imageMode && (
            <ActiveOption
              label={t("Image")}
              offLabel={t("Disable image generation")}
              onOff={() => setImageMode(false)}
              disabled={isDisabled}
            />
          )}
          {showWebSearch && webSearchState === "available" && searchesLeftLabel && (
            <span
              className="flex min-w-0 items-center gap-1 text-[11px] text-quill-muted"
              data-testid="web-search-quota"
              title={searchesExhausted ? t(WEB_SEARCH_OFFER_TEXT.noneLeft) : searchesLeftLabel}
            >
              {/* Short on phones, where the toolbar has little room. */}
              <span className="whitespace-nowrap sm:hidden">{t("{n} left", { n: webSearchQuota?.remaining ?? 0 })}</span>
              <span className="hidden truncate sm:inline">
                {searchesExhausted ? t(WEB_SEARCH_OFFER_TEXT.noneLeft) : searchesLeftLabel}
              </span>
              {searchesExhausted && webSearchCanUpgrade && !inAndroidApp && (
                <Link href={sitePath(locale, "/pricing")} className="text-quill-text underline underline-offset-2">
                  {t(WEB_SEARCH_OFFER_TEXT.upgrade)}
                </Link>
              )}
            </span>
          )}
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              disabled={isDisabled}
              aria-label={t("Mode: {mode}", { mode: currentModeLabel })}
              className="h-10 shrink-0 gap-1.5 rounded-xl px-3 text-[13px] font-medium text-quill-text hover:bg-quill-surface-2"
            >
              {currentModeLabel}
              <ChevronDownIcon className="h-3.5 w-3.5 text-quill-muted" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="w-72 border-quill-border bg-quill-surface">
            {visibleModes.map((m) => {
              const isEnabled = enabledModes.has(m.id);
              return (
                <DropdownMenuItem
                  key={m.id}
                  // The other modes open the prices, which the Android app does not show.
                  disabled={!isEnabled && inAndroidApp}
                  onClick={() => (isEnabled ? onModeChange(m.id) : router.push(sitePath(locale, "/pricing")))}
                  className={MENU_ITEM_CLASS}
                >
                  <span className="flex flex-1 flex-col">
                    <span className={isEnabled ? "font-medium text-quill-text" : "text-quill-muted"}>{t(m.label)}</span>
                    <span className="text-xs text-quill-muted">{t(m.desc)}</span>
                  </span>
                  {!isEnabled ? (
                    <span className="rounded-full border border-quill-border-2 px-2 py-0.5 text-[11px] text-quill-muted">
                      {t("Paid")}
                    </span>
                  ) : mode === m.id ? (
                    <CheckIcon className="mt-0.5 h-4 w-4 shrink-0" aria-label={t("Selected")} />
                  ) : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        {isWorking && onStop ? (
          <Button
            onClick={onStop}
            type="button"
            size="icon"
            aria-label={t("Stop generation")}
            className="h-10 w-10 shrink-0 rounded-xl bg-quill-text text-quill-bg hover:bg-quill-text/90"
          >
            <StopIcon className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            onClick={handleSend}
            type="button"
            size="icon"
            disabled={sendBlocked}
            aria-label={imageMode ? t("Create") : t("Send")}
            style={{ touchAction: "manipulation" }}
            className="h-10 w-10 shrink-0 rounded-xl bg-quill-text text-quill-bg hover:bg-quill-text/90 disabled:opacity-35"
          >
            {isGeneratingImage ? (
              <ArrowPathIcon className="h-4.5 w-4.5 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowUpIcon className="h-4.5 w-4.5" strokeWidth={2} aria-hidden="true" />
            )}
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <>
      {mascot && <NirloBee {...mascot} draft={value} />}
      {box}
    </>
  );
}

/** An option turned on from the "+" menu; pressing it turns the option off. */
function ActiveOption({
  label,
  offLabel,
  onOff,
  disabled,
}: {
  label: string;
  offLabel: string;
  onOff: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onOff}
      disabled={disabled}
      aria-label={offLabel}
      title={offLabel}
      className="h-8 shrink-0 gap-1.5 rounded-lg bg-quill-surface-2 px-2.5 text-xs font-medium text-quill-text"
    >
      {label}
      <XMarkIcon className="h-3.5 w-3.5 text-quill-muted" aria-hidden="true" />
    </Button>
  );
}
