"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import {
  CheckIcon,
  ChartBarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Cog6ToothIcon,
  ShieldCheckIcon,
  SwatchIcon,
  UserCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { DailyLimits } from "@/components/settings/DailyLimits";
import { DeleteAccount } from "@/components/settings/DeleteAccount";
import { AppearancePanel, GeneralPanel, PrivacyPanel, Row } from "@/components/settings/PreferencePanels";
import { SignOutButton } from "@/components/settings/SignOutButton";
import {
  type AppSettings,
  loadAppSettings,
  saveAppSettings,
} from "@/lib/ui-settings";
import { initialSettingsView, settingsViewAfterBack, type SettingsSection } from "@/lib/settings/window-view";
import { useAndroidApp } from "@/components/AndroidApp";
import { useLocale, usePlanText, useT } from "@/components/LocaleProvider";
import { sitePath } from "@/lib/i18n/site-path";
import { PRO_SALES_OPEN } from "@/lib/stripe/types";
import type { Message } from "@/lib/i18n/translate";

// ── Types ────────────────────────────────────────────────────────────────────

export type { AppSettings } from "@/lib/ui-settings";
export const loadSettings = loadAppSettings;

// ── The window ───────────────────────────────────────────────────────────────

/**
 * The window itself. The portal puts it in <body>: inside the phone's sliding menu, "fixed" would
 * be the menu's width, not the screen's. The dialog handles Escape, outside clicks and focus.
 */
function SettingsFrame({ children }: { children: React.ReactNode }) {
  // The window has no Radix trigger to give the focus back to: remember what had it.
  const openerRef = useRef<Element | null>(null);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        className="fixed inset-0 z-100"
        style={{ background: "rgba(0,0,0,0.7)", backdropFilter: "blur(6px)" }}
      />
      <div className="pointer-events-none fixed inset-0 z-100 flex items-center justify-center md:p-4">
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={() => { openerRef.current = document.activeElement; }}
          onCloseAutoFocus={() => { if (openerRef.current instanceof HTMLElement) openerRef.current.focus(); }}
          className="pt-safe pointer-events-auto relative flex h-dvh w-full flex-col overflow-hidden bg-quill-surface-2 shadow-2xl outline-none animate-fade-in md:h-[520px] md:max-h-[90vh] md:w-[680px] md:max-w-[95vw] md:rounded-2xl md:border md:border-quill-border"
        >
          {children}
        </DialogPrimitive.Content>
      </div>
    </DialogPrimitive.Portal>
  );
}

// ── Sections ─────────────────────────────────────────────────────────────────

const SECTIONS: { id: SettingsSection; label: Message; icon: React.ReactNode }[] = [
  {
    id: "general",
    label: "General",
    icon: <Cog6ToothIcon className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    id: "usage",
    label: "Daily limits",
    icon: <ChartBarIcon className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    id: "appearance",
    label: "Appearance",
    icon: <SwatchIcon className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    id: "privacy",
    label: "Privacy",
    icon: <ShieldCheckIcon className="h-3.5 w-3.5" aria-hidden="true" />,
  },
  {
    id: "account",
    label: "Account",
    icon: <UserCircleIcon className="h-3.5 w-3.5" aria-hidden="true" />,
  },
];

// ── Main Modal ────────────────────────────────────────────────────────────────

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  /** Opens on this section; on a phone, "back" then closes the window. */
  initialSection?: SettingsSection;
}

type UsageData = {
  planLabel: string;
  canUsePaidModes: boolean;
  messagesUsedToday: number;
  recommendedDailyLimit: number;
  usagePercent: number;
  limits: {
    fast: number;
    thinking: number;
    advanced: number;
  };
  webSearchState: "available" | "coming-soon";
  imageGenerationState: "auth-required";
};

export function SettingsModal({ open, onClose, initialSection }: SettingsModalProps) {
  const t = useT();
  const inAndroidApp = useAndroidApp();
  const planText = usePlanText();
  const locale = useLocale();
  const router = useRouter();
  const [view, setView] = useState(() => initialSettingsView(initialSection));
  const { section, detail: phoneDetail } = view;
  // Loaded fresh on every mount (component unmounts when closed via `if (!open) return null`)
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [saved, setSaved] = useState(false);
  const [accountName, setAccountName] = useState("");
  const [accountEmail, setAccountEmail] = useState("user@example.com");
  const [planLabel, setPlanLabel] = useState("Free");
  const [usageData, setUsageData] = useState<UsageData | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);

  useEffect(() => {
    if (!open) return;

    const loadAccount = async () => {
      setUsageLoading(true);
      try {
        const [{ authClient }, entitlementsRes, usageRes] = await Promise.all([
          import("@/lib/auth/client"),
          fetch("/api/me/entitlements", { cache: "no-store" }),
          fetch("/api/me/usage", { cache: "no-store" }),
        ]);

        const session = await authClient.getSession();
        const user = session.data?.user;
        if (user) {
          setAccountName(user.name ?? user.email?.split("@")[0] ?? "");
          setAccountEmail(user.email ?? "");
        }

        if (entitlementsRes.ok) {
          const entitlements = (await entitlementsRes.json()) as { planLabel?: string };
          if (entitlements.planLabel) setPlanLabel(entitlements.planLabel);
        }

        if (usageRes.ok) {
          const usage = (await usageRes.json()) as UsageData;
          setUsageData(usage);
        }
      } catch {
        setPlanLabel("Free");
      } finally {
        setUsageLoading(false);
      }
    };

    void loadAccount();
  }, [open]);

  const update = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings((s) => ({ ...s, [key]: value }));
  }, []);

  const handleSave = () => {
    saveAppSettings(settings);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  if (!open) return null;

  const sectionLabel = SECTIONS.find((s) => s.id === section)?.label ?? "Settings";
  const close = () => {
    // The desktop keeps the section it was on; the phone starts again from its list.
    setView((v) => ({ ...v, detail: initialSection !== undefined }));
    onClose();
  };
  const back = () => {
    const next = settingsViewAfterBack(view, initialSection);
    if (next === "close") close();
    else setView(next);
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(next) => { if (!next) close(); }}>
      <SettingsFrame>
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 md:px-6 md:py-4 border-b border-quill-border shrink-0">
          {phoneDetail && (
            <Button
              type="button"
              variant="ghost"
              onClick={back}
              aria-label={t("Back")}
              className="h-11 w-11 shrink-0 rounded-lg p-0 text-quill-text md:hidden"
            >
              <ChevronLeftIcon className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
          {phoneDetail && <h2 className="flex-1 text-lg font-semibold text-quill-text md:hidden">{t(sectionLabel)}</h2>}
          <div className={phoneDetail ? "max-md:hidden" : ""}>
            <DialogPrimitive.Title asChild>
              <h2 className="text-base font-semibold text-quill-text">{t("Settings")}</h2>
            </DialogPrimitive.Title>
            <p className="text-xs text-quill-muted mt-0.5">{t("Manage your Nirlo preferences")}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            onClick={close}
            aria-label={t("Close settings")}
            className="h-8 w-8 rounded-lg p-0 text-quill-muted hover:text-quill-text hover:bg-quill-surface-2"
          >
            <XMarkIcon className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Body */}
        <div className="flex flex-1 min-h-0">
          {/* Left nav */}
          <nav
            aria-label={t("Settings sections")}
            className={`w-full shrink-0 flex-col gap-0.5 p-3 md:flex md:w-44 md:border-r md:border-quill-border ${phoneDetail ? "hidden" : "flex"}`}
          >
            {SECTIONS.map((s) => (
              <Button
                key={s.id}
                type="button"
                variant="ghost"
                onClick={() => {
                  setView({ section: s.id, detail: true });
                }}
                className={`flex h-auto w-full items-center justify-start gap-2.5 rounded-lg px-3 py-2 text-left text-sm max-md:min-h-13 max-md:text-base ${
                  section === s.id
                    ? "bg-quill-border/60 font-semibold text-quill-text max-md:bg-transparent max-md:font-medium"
                    : "text-quill-muted hover:text-quill-text hover:bg-quill-surface-2 max-md:text-quill-text"
                }`}
              >
                {s.icon}
                {t(s.label)}
                <ChevronRightIcon className="ml-auto h-4 w-4 text-quill-muted md:hidden" aria-hidden="true" />
              </Button>
            ))}
          </nav>

          {/* Right content */}
          <div className={`min-w-0 flex-1 overflow-y-auto px-4 py-2 md:block md:px-6 ${phoneDetail ? "" : "hidden"}`}>

            {/* General */}
            {section === "general" && (
              <>
                <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pt-3 pb-1">{t("General")}</p>
                <GeneralPanel settings={settings} update={update} />
              </>
            )}

            {/* Daily limits */}
            {section === "usage" && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pt-3 pb-1">{t("Live usage")}</p>

                {usageLoading && (
                  <div className="p-4 rounded-xl bg-quill-surface border border-quill-border text-sm text-quill-muted">
                    {t("Loading usage data...")}
                  </div>
                )}

                {!usageLoading && usageData && (
                  <>
                    <div className="p-4 rounded-xl bg-quill-surface border border-quill-border space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-quill-text">{t("Messages today")}</span>
                        <span className="text-sm font-semibold text-quill-accent-2">
                          {usageData.messagesUsedToday} / {usageData.recommendedDailyLimit}
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-quill-border overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${usageData.usagePercent}%`, background: "linear-gradient(to right, #EF4444, #F87171)" }}
                        />
                      </div>
                      <p className="text-[11px] text-quill-muted">{t("Current plan: {plan}", { plan: planText(usageData.planLabel) })}</p>
                    </div>

                    <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pt-3 pb-1">{t("Messages per mode")}</p>
                    <DailyLimits limits={usageData.limits} canUsePaidModes={usageData.canUsePaidModes} />

                    <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pt-3 pb-1">{t("Feature status")}</p>
                    <div className="p-3 rounded-xl bg-quill-surface border border-quill-border space-y-2 text-sm text-quill-muted">
                      <div className="flex items-center justify-between">
                        <span>{t("Web search")}</span>
                        <span className={usageData.webSearchState === "available" ? "text-quill-green" : "text-quill-muted"}>
                          {usageData.webSearchState === "available" ? t("Available") : t("Coming soon")}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>{t("Image generation")}</span>
                        <span className="text-quill-green">{t("Signed-in users")}</span>
                      </div>
                    </div>
                  </>
                )}

                {!usageLoading && !usageData && (
                  <div className="p-4 rounded-xl bg-quill-surface border border-quill-border text-sm text-quill-muted">
                    {t("Unable to load usage data right now.")}
                  </div>
                )}
              </div>
            )}

            {/* Appearance */}
            {section === "appearance" && (
              <>
                <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pt-3 pb-1">{t("Appearance")}</p>
                <AppearancePanel settings={settings} update={update} />
              </>
            )}

            {/* Privacy */}
            {section === "privacy" && (
              <>
                <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pt-3 pb-1">{t("Privacy")}</p>
                <PrivacyPanel />
              </>
            )}

            {/* Account */}
            {section === "account" && (
              <div>
                <p className="text-[11px] font-semibold text-quill-muted uppercase tracking-wider pt-3 pb-1">{t("Account")}</p>

                <div className="flex items-center gap-3 py-3.5 border-b border-quill-border-2">
                  <div className="w-10 h-10 rounded-full bg-quill-accent-2 flex items-center justify-center text-sm font-bold text-white shrink-0">
                    {(accountName || accountEmail || "U")[0]?.toUpperCase() ?? "U"}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-quill-text">{accountName || t("User")}</p>
                    <p className="text-xs text-quill-muted">{accountEmail}</p>
                  </div>
                </div>

                <Row label={t("Current plan")} hint={t("Your active subscription tier")}>
                  <span className="px-2.5 py-1 rounded-full bg-quill-border text-xs font-medium text-quill-muted">
                    {planText(planLabel)}
                  </span>
                </Row>

                {planLabel === "Free" && !inAndroidApp && (
                  <div className="mt-3 p-4 rounded-xl border border-quill-glow-22 bg-quill-glow-05">
                    <p className="text-sm font-semibold text-quill-text">{t(PRO_SALES_OPEN ? "Upgrade to Pro" : "Pro is coming soon")}</p>
                    <p className="text-xs text-quill-muted mt-1 mb-3">
                      {usageData
                        ? t("Think and Pro modes, with up to {n} messages a day.", { n: usageData.limits.advanced })
                        : t("Think and Pro modes, with higher daily limits.")}
                    </p>
                    <Button
                      onClick={() => router.push(sitePath(locale, "/pricing"))}
                      type="button"
                      className="h-auto rounded-xl bg-quill-accent px-4 py-2 text-xs font-medium text-white hover:bg-quill-accent-2"
                    >
                      {t("View plans")}
                    </Button>
                  </div>
                )}

                <div className="space-y-3 pt-4">
                  <SignOutButton />
                  <DeleteAccount />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className={`items-center justify-between px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] md:flex md:px-6 border-t border-quill-border shrink-0 ${phoneDetail ? "flex" : "hidden"}`}>
          <span className="text-[11px] text-quill-muted">Nirlo v1.0.0</span>
          {/* The other sections have nothing to save. */}
          {(section === "general" || section === "appearance") && (
            <Button
              onClick={handleSave}
              type="button"
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium transition-all ${
                saved
                  ? "bg-quill-green text-white"
                  : "bg-quill-accent hover:bg-quill-accent-2 text-white"
              }`}
            >
              {saved ? (
                <>
                  <CheckIcon className="h-3.25 w-3.25" aria-hidden="true" />
                  {t("Saved")}
                </>
              ) : (
                t("Save changes")
              )}
            </Button>
          )}
        </div>
      </SettingsFrame>
    </DialogPrimitive.Root>
  );
}

