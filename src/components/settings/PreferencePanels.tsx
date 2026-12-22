"use client";

import { USER_PRESET_TEMPLATES, type UserInstructionProfile } from "@/lib/extensions/customization";
import { Button } from "@/components/ui/button";
import { Select as UiSelect, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { AppSettings } from "@/lib/ui-settings";

// The preferences kept in this browser. The settings page and the settings window both show them.

// ── Sub-components ───────────────────────────────────────────────────────────

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    // Touch screens give every button a 44 px minimum, which turns the switch into a disc: keep
    // its shape and extend the touch area around it instead.
    <Switch
      checked={on}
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
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <UiSelect value={value} onValueChange={onChange}>
      <SelectTrigger className="h-9 w-44 rounded-lg border-quill-border-2 bg-quill-surface-2 text-sm">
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

const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "fr", label: "French" },
  { value: "es", label: "Spanish" },
  { value: "de", label: "German" },
  { value: "pt", label: "Portuguese" },
  { value: "it", label: "Italian" },
  { value: "ja", label: "Japanese" },
  { value: "zh", label: "Chinese" },
  { value: "ar", label: "Arabic" },
  { value: "ko", label: "Korean" },
];

const MODES = [
  { value: "fast", label: "Fast", desc: "Quick responses" },
  { value: "thinking", label: "Think", desc: "Deep reasoning" },
  { value: "advanced", label: "Pro", desc: "Best quality" },
] as const;

const CHOICE_ON = "bg-quill-text text-quill-bg hover:bg-quill-text hover:text-quill-bg";

interface PanelProps {
  settings: AppSettings;
  update: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export function GeneralPanel({ settings, update }: PanelProps) {
  return (
    <div>
      <Row label="Language" hint="Interface and response language">
        <SettingSelect value={settings.language} onChange={(v) => update("language", v)} options={LANGUAGES} />
      </Row>

      <Row label="Default mode" hint="Model used when starting a new chat">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-quill-bg border border-quill-border">
          {MODES.map((m) => (
            <Button
              key={m.value}
              type="button"
              variant="ghost"
              onClick={() => update("defaultMode", m.value)}
              aria-label={m.desc}
              className={`h-auto rounded-md px-2.5 py-1 text-xs font-medium ${
                settings.defaultMode === m.value ? CHOICE_ON : "text-quill-muted hover:text-quill-muted"
              }`}
            >
              {m.label}
            </Button>
          ))}
        </div>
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

export function AppearancePanel({ settings, update }: PanelProps) {
  return (
    <div>
      <Row label="Theme" hint="Color scheme for the interface">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-quill-bg border border-quill-border">
          {[
            { value: "dark", label: "Dark" },
            { value: "system", label: "System" },
          ].map((t) => (
            <Button
              key={t.value}
              type="button"
              variant="ghost"
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                t.value === "dark" ? CHOICE_ON : "text-quill-muted hover:text-quill-muted"
              }`}
            >
              {t.label}
            </Button>
          ))}
        </div>
      </Row>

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

      <div className="mt-4 p-3 rounded-xl bg-quill-surface border border-quill-border">
        <p className="text-xs text-quill-muted">Additional themes (light mode, high contrast) are coming soon.</p>
      </div>
    </div>
  );
}

export function PrivacyPanel({ settings, update }: PanelProps) {
  return (
    <div>
      <Row label="Usage analytics" hint="Help improve Nirlo by sharing anonymous usage data">
        <Toggle on={settings.analyticsEnabled} onChange={(v) => update("analyticsEnabled", v)} />
      </Row>

      <Row label="Chat history" hint="Save conversations to your account for later access">
        <Toggle on={true} onChange={() => {}} />
      </Row>

      <Row label="Training data" hint="Allow your conversations to improve future models">
        <Toggle on={false} onChange={() => {}} />
      </Row>

      <div className="mt-4 p-3 rounded-xl bg-quill-surface border border-quill-border space-y-1.5">
        <p className="text-xs font-medium text-quill-muted">Data & Privacy</p>
        <p className="text-xs text-quill-muted">
          Your conversations are encrypted and stored securely. We never sell your data.
        </p>
        <Button
          type="button"
          variant="ghost"
          className="h-auto justify-start p-0 text-xs text-quill-accent hover:bg-transparent hover:text-quill-accent-2"
        >
          Download your data
        </Button>
      </div>
    </div>
  );
}
