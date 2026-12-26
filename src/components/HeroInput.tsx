"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightIcon, PaperClipIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { HERO_FR } from "@/lib/i18n/site-client-fr";
import { translate, type Locale } from "@/lib/i18n/translate";

type HeroMessage = keyof typeof HERO_FR;

/** The box is only on the public home page, whose address gives the language. */
export function heroText(locale: Locale, message: HeroMessage, values?: Readonly<Record<string, string>>): string {
  return translate(locale === "fr" ? HERO_FR : null, message, values);
}

export const PLACEHOLDERS: readonly HeroMessage[] = [
  "Build a Next.js landing page with Tailwind and animations...",
  "Write 5 cold email variants for my B2B SaaS targeting CTOs...",
  "Analyze my Q4 sales data and find growth opportunities...",
  "Create a 30-day social media content calendar for my startup...",
  "Explain quantum computing in simple terms with examples...",
];

// What "Accept" puts in the box: the whole example, even while it is still being typed out.
// Reduced motion always shows the first one. Null when the box already has text.
export function suggestionToAccept(input: {
  value: string;
  placeholderIndex: number;
  reducedMotion: boolean;
  locale?: Locale;
}): string | null {
  if (input.value.trim()) return null;
  const example = PLACEHOLDERS[input.reducedMotion ? 0 : input.placeholderIndex];
  return example ? heroText(input.locale ?? "en", example) : null;
}

// One-click starters under the input. Each fills the box so the user can edit before sending;
// Auto mode then picks the right model for it. None asks for a web search: most visitors have no
// account, and web search needs one.
export const STARTER_PROMPTS: { label: HeroMessage; prompt: HeroMessage }[] = [
  { label: "Build a page", prompt: "Build a landing page for a coffee subscription startup with Tailwind." },
  { label: "Write", prompt: "Write 3 short cold email variants for a B2B SaaS targeting CTOs." },
  { label: "Analyze", prompt: "Analyze the pros and cons of moving our app from REST to GraphQL." },
  { label: "Plan", prompt: "Plan the first week of a new client project, with one goal for each day." },
];

const HOMEPAGE_FILE_HANDOFF_PREFIX = "quill_home_file_handoff_v1:";
const MAX_HOMEPAGE_FILE_BYTES = 1_500_000;

type HomepageFileHandoffPayload = {
  name: string;
  type: string;
  lastModified: number;
  dataUrl: string;
};

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read file as data URL"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export function HeroInput({ locale = "en" }: { locale?: Locale }) {
  const t = (message: HeroMessage, values?: Readonly<Record<string, string>>) => heroText(locale, message, values);
  const router = useRouter();
  const [value, setValue] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [displayed, setDisplayed] = useState("");
  const [isTyping, setIsTyping] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefersReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!inputRef.current) return;
    inputRef.current.style.height = "auto";
    inputRef.current.style.height = `${Math.min(inputRef.current.scrollHeight, 140)}px`;
  }, [value]);

  // Animate placeholder cycling
  useEffect(() => {
    if (value) return; // stop animation when user is typing

    if (prefersReducedMotion) {
      // This effect drives the typewriter animation and resets its text/typing flags whenever its inputs change
      // (the setters further down do the same). The rule only reports the first one.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- animation reset belongs to this effect
      setDisplayed(heroText(locale, PLACEHOLDERS[0]));
      setIsTyping(false);
      return;
    }

    const target = heroText(locale, PLACEHOLDERS[placeholderIndex]);
    let i = 0;
    setDisplayed("");
    setIsTyping(true);

    const typeInterval = setInterval(() => {
      i++;
      setDisplayed(target.slice(0, i));
      if (i >= target.length) {
        clearInterval(typeInterval);
        setIsTyping(false);
        // Pause, then move to next
        setTimeout(() => {
          setPlaceholderIndex((idx) => (idx + 1) % PLACEHOLDERS.length);
        }, 2800);
      }
    }, 28);

    return () => clearInterval(typeInterval);
  }, [placeholderIndex, value, prefersReducedMotion, locale]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setHandoffError(null);

    let task = value.trim();
    if (!task && selectedFile) {
      task = t("Analyze the attached file: {name}", { name: selectedFile.name });
    }
    if (!task) return;

    const params = new URLSearchParams({ q: task });

    if (selectedFile) {
      if (selectedFile.size > MAX_HOMEPAGE_FILE_BYTES) {
        setHandoffError(t("File is too large for homepage handoff. Open Agent and attach it there."));
        return;
      }

      const handoffId = crypto.randomUUID();
      try {
        const payload: HomepageFileHandoffPayload = {
          name: selectedFile.name,
          type: selectedFile.type,
          lastModified: selectedFile.lastModified,
          dataUrl: await fileToDataUrl(selectedFile),
        };
        sessionStorage.setItem(`${HOMEPAGE_FILE_HANDOFF_PREFIX}${handoffId}`, JSON.stringify(payload));
        params.set("hf", handoffId);
      } catch {
        setHandoffError(t("Could not prepare file handoff. Open Agent and attach it there."));
        return;
      }
    }

    router.push(`/agent?${params.toString()}`);
  };

  const acceptSuggestion = () => {
    const suggestion = suggestionToAccept({ value, placeholderIndex, reducedMotion: prefersReducedMotion, locale });
    if (suggestion) setValue(suggestion);
  };

  const applyStarter = (prompt: string) => {
    setValue(prompt);
    inputRef.current?.focus();
  };

  const showTabChip = !value.trim();

  const triggerFilePicker = () => {
    fileInputRef.current?.click();
  };

  const clearSelectedFile = () => {
    setSelectedFile(null);
    setHandoffError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  return (
    <form onSubmit={handleSubmit} className="relative w-full max-w-2xl mx-auto">
      <div className="rounded-2xl border border-[rgba(239,68,68,0.22)] bg-quill-surface focus-within:border-[rgba(239,68,68,0.45)] focus-within:shadow-[0_0_20px_rgba(239,68,68,0.08)] transition-all duration-200">
        <div className="flex items-center gap-2 px-4 pt-3 pb-0.5 text-[11px] text-quill-muted">
          <span className="w-1.5 h-1.5 rounded-full bg-quill-accent" />
          {t("Describe a task")}
        </div>

        <div className="px-3 pb-3 pt-1">
          <Input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              setHandoffError(null);
              setSelectedFile(file ?? null);
            }}
          />

          <div className="min-h-28 sm:min-h-24">
            <Textarea
              ref={inputRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Tab" && !e.shiftKey) {
                  e.preventDefault();
                  acceptSuggestion();
                  return;
                }

                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={isTyping ? displayed + "▌" : displayed}
              rows={2}
              className="w-full min-h-22 min-w-0 resize-none overflow-y-auto border-0 bg-transparent px-5 pb-3 pt-4 text-sm leading-relaxed text-quill-text placeholder:text-quill-muted shadow-none focus-visible:ring-0 sm:min-h-20 sm:text-base"
              autoComplete="off"
              spellCheck="false"
              aria-label={t("Describe your task")}
            />

            <div className="flex items-center justify-between px-2 pb-2">
              <Button
                type="button"
                aria-label={t("Attach a file")}
                onClick={triggerFilePicker}
                variant="ghost"
                size="icon"
                className="h-10 w-10 shrink-0 rounded-xl border border-quill-border-2 bg-quill-accent-glow text-quill-accent-2 hover:bg-[rgba(239,68,68,0.16)]"
              >
                <PaperClipIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>

              <div className="flex items-center gap-2">
              <Button
                type="button"
                onClick={acceptSuggestion}
                variant="ghost"
                className={`inline-flex h-10 items-center gap-1 rounded-xl border border-quill-border-2 bg-quill-accent-glow px-2.5 text-[11px] text-quill-accent-2 hover:border-[rgba(239,68,68,0.45)] hover:text-white ${
                  showTabChip ? "opacity-100" : "opacity-0 pointer-events-none"
                }`}
                aria-label={t("Accept suggestion")}
                aria-hidden={!showTabChip}
                tabIndex={showTabChip ? 0 : -1}
              >
                <kbd className="keyboard-hint rounded border border-[rgba(239,68,68,0.4)] bg-quill-bg px-1 font-mono text-[10px] leading-4 text-quill-text">Tab</kbd>
                {t("Accept")}
              </Button>

              <Button
                type="submit"
                aria-label={t("Run task")}
                disabled={!value.trim() && !selectedFile}
                size="icon"
                className="h-10 w-10 shrink-0 rounded-xl bg-quill-accent text-white hover:bg-quill-accent-2"
              >
                <ArrowRightIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              </div>
            </div>
          </div>
        </div>

        {selectedFile && (
          <div className="px-4 pb-3">
            <div className="inline-flex items-center gap-2 rounded-lg border border-[rgba(239,68,68,0.25)] bg-quill-accent-glow px-2.5 py-1 text-[11px] text-quill-accent-2">
              <span className="max-w-55 truncate sm:max-w-90" title={selectedFile.name}>{selectedFile.name}</span>
              <Button
                type="button"
                onClick={clearSelectedFile}
                variant="ghost"
                size="icon"
                className="h-5 w-5 rounded p-0 text-quill-muted hover:text-quill-text hover:bg-quill-surface-2"
                aria-label={t("Remove attached file")}
              >
                <XMarkIcon className="h-3 w-3" aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap justify-center gap-2" aria-label={t("Starter prompts")}>
        {STARTER_PROMPTS.map((starter) => (
          <Button
            key={starter.label}
            type="button"
            variant="ghost"
            onClick={() => applyStarter(t(starter.prompt))}
            title={t(starter.prompt)}
            className="h-11 rounded-xl border border-quill-border-2 bg-quill-surface px-3 text-xs text-quill-muted hover:border-[rgba(239,68,68,0.45)] hover:text-quill-text"
          >
            {t(starter.label)}
          </Button>
        ))}
      </div>

      <div className="mt-2 min-h-9 text-center">
        <p className="text-[11px] text-quill-muted">
          <span className="keyboard-hint">{t("Press Tab to accept suggestion, Enter to send. ")}</span>
          {t("No account needed. Web search needs a free account.")}
        </p>
        <p aria-live="polite" className="mt-1 min-h-4 text-[11px] text-quill-accent-2">
          {handoffError ?? ""}
        </p>
      </div>
    </form>
  );
}
