"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import {
  ANSWER_LANGUAGES,
  USER_PRESET_TEMPLATES,
  type AnswerLanguage,
  type UserInstructionProfile,
} from "@/lib/extensions/customization";
import { DownloadData } from "@/components/settings/DownloadData";
import { Button } from "@/components/ui/button";
import { Select as UiSelect, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { themeOptions } from "@/lib/theme";
import type { AppSettings } from "@/lib/ui-settings";
import { isUsageAnalyticsOn, setUsageAnalytics, subscribeToUsageAnalytics } from "@/lib/usage-analytics";

// The preferences kept in this browser. The settings page and the settings window both show them.

// ── Sub-components ───────────────────────────────────────────────────────────

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    // Touch screens give every button a 44 px minimum, which turns the switch into a disc: keep
    // its shape and extend the touch area around it instead.
    <Switch
      checked={on}
      aria-label={label}
      onCheckedChange={onChange}
      className="relative min-h-0! min-w-0! before:absolute before:-inset-x-1 before:-inset-y-3 before:content-['']"
    />
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5 border-b border-quill-border-2">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-quill-text">{label}</p>
        {hint && <p className="text-xs text-quill-muted mt-0.5">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function SettingSelect({
  label,
  value,
  onChange,
  options,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <UiSelect value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="h-9 w-44 rounded-lg border-quill-border-2 bg-quill-surface-2 text-sm">
        <SelectValue />
      </SelectTrigger>
      {/* Above the settings window, which is z-100: both are placed in <body>. */}
      <SelectContent className="z-110">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </UiSelect>
  );
}

const CHOICE_ON = "bg-quill-text text-quill-bg hover:bg-quill-text hover:text-quill-bg";

interface PanelProps {
  settings: AppSettings;
  update: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export function GeneralPanel({ settings, update }: PanelProps) {
  return (
    <div>
      <Row
        label="Answer language"
        hint="Automatic follows the language you write in. Menus and buttons stay in English."
      >
        <SettingSelect
          label="Answer language"
          value={settings.instructionProfile.language}
          onChange={(v) =>
            update("instructionProfile", { ...settings.instructionProfile, language: v as AnswerLanguage })
          }
          options={[
            { value: "auto", label: "Automatic" },
            ...Object.entries(ANSWER_LANGUAGES).map(([value, { label }]) => ({ value, label })),
          ]}
        />
      </Row>

      <Row label="Send on Enter" hint="Press Enter to send; Shift+Enter for new line">
        <Toggle on={settings.sendOnEnter} onChange={(v) => update("sendOnEnter", v)} />
      </Row>

      <Row label="Auto-open Canvas" hint="Automatically open canvas when a page is generated">
        <Toggle on={settings.autoOpenCanvas} onChange={(v) => update("autoOpenCanvas", v)} />
      </Row>

      <div className="pt-4">
        <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pb-2">Nirlo customization</p>
        <div className="p-3 rounded-xl bg-quill-surface border border-quill-border space-y-3">
          <div>
            <p className="text-xs text-quill-muted mb-1.5">Preset profile</p>
            <SettingSelect
              value={settings.instructionProfile.preset}
              onChange={(v) =>
                update("instructionProfile", {
                  ...settings.instructionProfile,
                  preset: v as UserInstructionProfile["preset"],
                })
              }
              options={Object.entries(USER_PRESET_TEMPLATES).map(([value, meta]) => ({ value, label: meta.label }))}
            />
          </div>

          <div>
            <p className="text-xs text-quill-muted mb-1.5">Additional instructions</p>
            <Textarea
              value={settings.instructionProfile.additionalInstructions}
              onChange={(e) =>
                update("instructionProfile", {
                  ...settings.instructionProfile,
                  additionalInstructions: e.target.value,
                })
              }
              placeholder="Example: Always keep responses concise, avoid placeholders, and prioritize practical execution steps."
              className="h-22 resize-none rounded-lg bg-quill-surface-2 text-xs"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Applied and kept in this browser as soon as it is chosen: "Save changes" is not needed. */
function ThemeRow() {
  const { theme, setTheme } = useTheme();
  return (
    <Row label="Theme" hint="Applies right away. System follows your device.">
      <div role="group" aria-label="Theme" className="flex items-center gap-1 p-0.5 rounded-lg bg-quill-bg border border-quill-border">
        {themeOptions(theme, setTheme).map(({ mode, label, selected, onSelect }) => (
          <Button
            key={mode}
            type="button"
            variant="ghost"
            aria-pressed={selected}
            onClick={onSelect}
            className={`h-auto rounded-md px-2.5 py-1 text-xs font-medium ${
              selected ? CHOICE_ON : "text-quill-muted hover:text-quill-text"
            }`}
          >
            {label}
          </Button>
        ))}
      </div>
    </Row>
  );
}

export function AppearancePanel({ settings, update }: PanelProps) {
  return (
    <div>
      <ThemeRow />

      <Row label="Compact messages" hint="Reduce padding between messages for a denser view">
        <Toggle on={settings.compactMessages} onChange={(v) => update("compactMessages", v)} />
      </Row>

      <Row label="Conversation layout" hint="Workspace uses Gemini-style assistant rendering">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-quill-bg border border-quill-border">
          {(
            [
              { value: "workspace", label: "Workspace" },
              { value: "chat", label: "Chat" },
            ] as const
          ).map((layout) => (
            <Button
              key={layout.value}
              type="button"
              variant="ghost"
              onClick={() => update("conversationLayout", layout.value)}
              className={`h-auto rounded-md px-2.5 py-1 text-xs font-medium ${
                settings.conversationLayout === layout.value ? CHOICE_ON : "text-quill-muted hover:text-quill-muted"
              }`}
            >
              {layout.label}
            </Button>
          ))}
        </div>
      </Row>

      <Row label="Assistant avatar" hint="Show assistant avatar on each response row">
        <Toggle on={settings.showAssistantAvatar} onChange={(v) => update("showAssistantAvatar", v)} />
      </Row>

      <Row label="Assistant bubbles" hint="Wrap assistant responses in chat bubbles">
        <Toggle on={settings.assistantBubbles} onChange={(v) => update("assistantBubbles", v)} />
      </Row>

      <Row label="Contextual actions" hint="Only reveal response actions on hover/focus">
        <Toggle on={settings.contextualActions} onChange={(v) => update("contextualActions", v)} />
      </Row>

      <Row label="Focus mode" hint="Collapse sidebar and secondary chrome for deep work">
        <Toggle on={settings.focusMode} onChange={(v) => update("focusMode", v)} />
      </Row>

      <Row label="Status surface" hint="Choose where live execution status appears">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-quill-bg border border-quill-border">
          {(
            [
              { value: "thread", label: "Thread" },
              { value: "hybrid", label: "Hybrid" },
            ] as const
          ).map((surface) => (
            <Button
              key={surface.value}
              type="button"
              variant="ghost"
              onClick={() => update("statusSurface", surface.value)}
              className={`h-auto rounded-md px-2.5 py-1 text-xs font-medium ${
                settings.statusSurface === surface.value ? CHOICE_ON : "text-quill-muted hover:text-quill-muted"
              }`}
            >
              {surface.label}
            </Button>
          ))}
        </div>
      </Row>
    </div>
  );
}

/** Applied and kept in this browser as soon as it is switched: "Save changes" is not needed. */
function UsageAnalyticsRow() {
  const on = useSyncExternalStore(subscribeToUsageAnalytics, isUsageAnalyticsOn, () => true);
  return (
    <Row
      label="Usage analytics"
      hint="Lets us count page views and measure page speed. Applies right away, in this browser only. Usage counted for your plan limits is not affected."
    >
      <Toggle label="Usage analytics" on={on} onChange={setUsageAnalytics} />
    </Row>
  );
}

export function PrivacyPanel() {
  return (
    <div>
      <UsageAnalyticsRow />
      <div className="mt-4 space-y-3 rounded-xl border border-quill-border bg-quill-surface p-3">
        <p className="text-xs font-medium text-quill-muted">Data & Privacy</p>
        <p className="text-xs text-quill-muted">
          Your conversations are encrypted and stored securely. We never sell your data.
        </p>
        <DownloadData />
      </div>
    </div>
  );
}
