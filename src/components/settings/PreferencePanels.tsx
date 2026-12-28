"use client";

import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  ANSWER_LANGUAGES,
  USER_PRESET_TEMPLATES,
  type AnswerLanguage,
  type UserInstructionProfile,
} from "@/lib/extensions/customization";
import { useDeviceAlerts } from "@/components/settings/DeviceAlerts";
import { DownloadData } from "@/components/settings/DownloadData";
import { Button } from "@/components/ui/button";
import { Select as UiSelect, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { saveLocale } from "@/lib/i18n/save-locale";
import type { Locale } from "@/lib/i18n/translate";
import { themeOptions } from "@/lib/theme";
import type { AppSettings } from "@/lib/ui-settings";
import { isUsageAnalyticsOn, setUsageAnalytics, subscribeToUsageAnalytics } from "@/lib/usage-analytics";
import { useLocale, useT } from "@/components/LocaleProvider";

// The preferences kept in this browser. The settings page and the settings window both show them.

// ── Sub-components ───────────────────────────────────────────────────────────

function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    // Touch screens give every button a 44 px minimum, which turns the switch into a disc: keep
    // its shape and extend the touch area around it instead.
    <Switch
      checked={on}
      aria-label={label}
      disabled={disabled}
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

const APP_LANGUAGES: { value: Locale; label: string }[] = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
];

/** Kept in a cookie, because the server writes the page in the right language at once. */
function AppLanguageRow() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  return (
    <Row label={t("App language")} hint={t("Menus, buttons and messages. Applies right away.")}>
      <SettingSelect
        label={t("App language")}
        value={locale}
        onChange={(value) => {
          saveLocale(value as Locale);
          router.refresh();
        }}
        options={APP_LANGUAGES}
      />
    </Row>
  );
}

function DeviceAlertsRow() {
  const t = useT();
  const { on, hint, disabled, change } = useDeviceAlerts();
  return (
    <Row label={t("Alerts on this device")} hint={hint}>
      <Toggle label={t("Alerts on this device")} on={on} disabled={disabled} onChange={(next) => void change(next)} />
    </Row>
  );
}

export function GeneralPanel({ settings, update }: PanelProps) {
  const t = useT();
  return (
    <div>
      <AppLanguageRow />

      <DeviceAlertsRow />

      <Row
        label={t("Answer language")}
        hint={t("Automatic follows the language you write in.")}
      >
        <SettingSelect
          label={t("Answer language")}
          value={settings.instructionProfile.language}
          onChange={(v) =>
            update("instructionProfile", { ...settings.instructionProfile, language: v as AnswerLanguage })
          }
          options={[
            { value: "auto", label: t("Automatic") },
            ...Object.entries(ANSWER_LANGUAGES).map(([value, { label }]) => ({ value, label })),
          ]}
        />
      </Row>

      <Row label={t("Send on Enter")} hint={t("Press Enter to send; Shift+Enter for new line")}>
        <Toggle on={settings.sendOnEnter} onChange={(v) => update("sendOnEnter", v)} />
      </Row>

      <Row label={t("Auto-open Canvas")} hint={t("Automatically open canvas when a page is generated")}>
        <Toggle on={settings.autoOpenCanvas} onChange={(v) => update("autoOpenCanvas", v)} />
      </Row>

      <div className="pt-4">
        <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pb-2">{t("Nirlo customization")}</p>
        <div className="p-3 rounded-xl bg-quill-surface border border-quill-border space-y-3">
          <div>
            <p className="text-xs text-quill-muted mb-1.5">{t("Preset profile")}</p>
            <SettingSelect
              value={settings.instructionProfile.preset}
              onChange={(v) =>
                update("instructionProfile", {
                  ...settings.instructionProfile,
                  preset: v as UserInstructionProfile["preset"],
                })
              }
              options={Object.entries(USER_PRESET_TEMPLATES).map(([value, meta]) => ({ value, label: t(meta.label) }))}
            />
          </div>

          <div>
            <p className="text-xs text-quill-muted mb-1.5">{t("Additional instructions")}</p>
            <Textarea
              value={settings.instructionProfile.additionalInstructions}
              onChange={(e) =>
                update("instructionProfile", {
                  ...settings.instructionProfile,
                  additionalInstructions: e.target.value,
                })
              }
              placeholder={t("Example: Always keep responses concise, avoid placeholders, and prioritize practical execution steps.")}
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
  const t = useT();
  const { theme, setTheme } = useTheme();
  return (
    <Row label={t("Theme")} hint={t("Applies right away. System follows your device.")}>
      <div role="group" aria-label={t("Theme")} className="flex items-center gap-1 p-0.5 rounded-lg bg-quill-bg border border-quill-border">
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
            {t(label)}
          </Button>
        ))}
      </div>
    </Row>
  );
}

export function AppearancePanel({ settings, update }: PanelProps) {
  const t = useT();
  return (
    <div>
      <ThemeRow />

      <Row label={t("Nirlo bee")} hint={t("Shows the bee above the message box, and a little snow in winter")}>
        <Toggle on={settings.showMascot} onChange={(v) => update("showMascot", v)} label={t("Nirlo bee")} />
      </Row>

      <Row label={t("Compact messages")} hint={t("Reduce padding between messages for a denser view")}>
        <Toggle on={settings.compactMessages} onChange={(v) => update("compactMessages", v)} />
      </Row>

      <Row label={t("Conversation layout")} hint={t("Workspace uses Gemini-style assistant rendering")}>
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
              {t(layout.label)}
            </Button>
          ))}
        </div>
      </Row>

      <Row label={t("Assistant avatar")} hint={t("Show assistant avatar on each response row")}>
        <Toggle on={settings.showAssistantAvatar} onChange={(v) => update("showAssistantAvatar", v)} />
      </Row>

      <Row label={t("Assistant bubbles")} hint={t("Wrap assistant responses in chat bubbles")}>
        <Toggle on={settings.assistantBubbles} onChange={(v) => update("assistantBubbles", v)} />
      </Row>

      <Row label={t("Contextual actions")} hint={t("Only reveal response actions on hover/focus")}>
        <Toggle on={settings.contextualActions} onChange={(v) => update("contextualActions", v)} />
      </Row>

      <Row label={t("Focus mode")} hint={t("Collapse sidebar and secondary chrome for deep work")}>
        <Toggle on={settings.focusMode} onChange={(v) => update("focusMode", v)} />
      </Row>

      <Row label={t("Status surface")} hint={t("Choose where live execution status appears")}>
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
              {t(surface.label)}
            </Button>
          ))}
        </div>
      </Row>
    </div>
  );
}

/** Applied and kept in this browser as soon as it is switched: "Save changes" is not needed. */
function UsageAnalyticsRow() {
  const t = useT();
  const on = useSyncExternalStore(subscribeToUsageAnalytics, isUsageAnalyticsOn, () => true);
  return (
    <Row
      label={t("Usage analytics")}
      hint={t("Lets us count page views and measure page speed. Applies right away, in this browser only. Usage counted for your plan limits is not affected.")}
    >
      <Toggle label={t("Usage analytics")} on={on} onChange={setUsageAnalytics} />
    </Row>
  );
}

export function PrivacyPanel() {
  const t = useT();
  return (
    <div>
      <UsageAnalyticsRow />
      <div className="mt-4 space-y-3 rounded-xl border border-quill-border bg-quill-surface p-3">
        <p className="text-xs font-medium text-quill-muted">{t("Data & Privacy")}</p>
        <p className="text-xs text-quill-muted">
          {t("Your conversations are encrypted and stored securely. We never sell your data.")}
        </p>
        <DownloadData />
      </div>
    </div>
  );
}
