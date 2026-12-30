"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  Cog6ToothIcon,
  ArrowRightStartOnRectangleIcon,
  ChevronDownIcon,
} from "@heroicons/react/24/outline";
import { authClient } from "@/lib/auth/client";
import { signOutToLogin } from "@/lib/auth/sign-out";
import { readDeviceAlerts } from "@/lib/push/device";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { useAndroidApp } from "@/components/AndroidApp";
import { useLocale, usePlanText, useT } from "@/components/LocaleProvider";
import { sitePath } from "@/lib/i18n/site-path";

type SessionData = {
  user: { id: string; name: string; email: string; image?: string | null } | null;
} | null;

interface AccountMenuProps {
  /** The avatar and its menu. `"below-lg"`: only where the full card would take the page title's place. */
  compact?: boolean | "below-lg";
}

export function AccountMenu({ compact = false }: AccountMenuProps) {
  const t = useT();
  const inAndroidApp = useAndroidApp();
  const planText = usePlanText();
  const locale = useLocale();
  const router = useRouter();
  const [session, setSession] = useState<SessionData>(null);
  const [sessionStatus, setSessionStatus] = useState<"loading" | "authenticated" | "unauthenticated">("loading");
  const [planLabel, setPlanLabel] = useState("Free");
  const [messagesUsedToday, setMessagesUsedToday] = useState<number>(0);
  const [recommendedDailyLimit, setRecommendedDailyLimit] = useState<number>(60);
  const [usagePercent, setUsagePercent] = useState<number>(0);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  useEffect(() => {
    const loadSession = async () => {
      try {
        setSessionStatus("loading");
        const result = await authClient.getSession();
        const data = result?.data;
        if (data?.user) {
          setSession({ user: data.user });
          setSessionStatus("authenticated");
          readDeviceAlerts().catch(() => {});
          fetch("/api/me/entitlements", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((entitlements: { planLabel?: string } | null) => {
              if (entitlements?.planLabel) setPlanLabel(entitlements.planLabel);
            })
            .catch(() => {});

          fetch("/api/me/usage", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((usage: { messagesUsedToday?: number; recommendedDailyLimit?: number; usagePercent?: number } | null) => {
              if (!usage) return;
              setMessagesUsedToday(usage.messagesUsedToday ?? 0);
              setRecommendedDailyLimit(usage.recommendedDailyLimit ?? 60);
              setUsagePercent(usage.usagePercent ?? 0);
            })
            .catch(() => {});
        } else {
          setSession(null);
          setSessionStatus("unauthenticated");
        }
      } catch {
        setSession(null);
        setSessionStatus("unauthenticated");
      }
    };

    void loadSession();
  }, []);

  if (sessionStatus !== "authenticated" || !session?.user) {
    return null;
  }

  const handleSignOut = async () => {
    if (!(await signOutToLogin())) toast({ title: t("Could not sign out. Please try again.") });
  };

  const userInitial = (session.user.name ?? session.user.email ?? "U")[0].toUpperCase();

  // Compact: just avatar + dropdown icon
  const compactMenu = (
    <>
      <div className="relative">
        <Button
          onClick={() => setDropdownOpen(!dropdownOpen)}
          variant="ghost"
          size="sm"
          className="flex items-center gap-1.5 px-2 py-1.5"
          title={`${session.user.name ?? session.user.email}`}
          aria-label={t("Account menu, {name}", { name: session.user.name ?? session.user.email })}
          aria-expanded={dropdownOpen}
        >
          <div className="w-6 h-6 rounded-full bg-quill-accent-2 flex items-center justify-center text-xs font-bold text-white">
            {userInitial}
          </div>
          <ChevronDownIcon className="w-3.5 h-3.5 text-quill-muted" aria-hidden="true" />
        </Button>

        {/* Dropdown menu */}
        {dropdownOpen && (
          <div className="absolute right-0 mt-1 w-48 rounded-lg border border-quill-border bg-quill-surface shadow-lg z-50">
            {/* User info */}
            <div className="px-3 py-2.5 border-b border-quill-border">
              <p className="text-sm font-medium text-quill-text truncate">
                {session.user.name ?? session.user.email?.split("@")[0] ?? t("User")}
              </p>
              <p className="text-[11px] text-quill-muted truncate">{session.user.email}</p>
            </div>

            {/* Usage summary */}
            <div className="px-3 py-2.5 border-b border-quill-border">
              <div className="flex items-center justify-between text-[11px] text-quill-muted">
                <span>{t("{used}/{limit} today", { used: messagesUsedToday, limit: recommendedDailyLimit })}</span>
                <span>{planText(planLabel)}</span>
              </div>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-quill-border">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${usagePercent}%`, background: "linear-gradient(to right, #EF4444, #F87171)" }}
                />
              </div>
              {planLabel === "Free" && !inAndroidApp && (
                <Button
                  onClick={() => {
                    setDropdownOpen(false);
                    router.push(sitePath(locale, "/pricing"));
                  }}
                  variant="ghost"
                  size="sm"
                  className="mt-2 h-auto px-0 py-0 text-[11px] text-quill-muted transition-colors hover:bg-transparent hover:text-quill-text"
                >
                  {t("See plans")}
                </Button>
              )}
            </div>

            {/* Actions */}
            <div className="p-1.5 space-y-1">
              <Button
                onClick={() => {
                  setDropdownOpen(false);
                  router.push("/settings");
                }}
                variant="ghost"
                size="sm"
                className="w-full justify-start"
              >
                <Cog6ToothIcon className="w-4 h-4" aria-hidden="true" />
                {t("Settings")}
              </Button>

              <Button
                onClick={() => {
                  handleSignOut();
                  setDropdownOpen(false);
                }}
                variant="ghost"
                size="sm"
                className="w-full justify-start text-quill-muted hover:text-quill-accent-2"
              >
                <ArrowRightStartOnRectangleIcon className="w-4 h-4" aria-hidden="true" />
                {t("Sign out")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </>
  );

  if (compact === true) return compactMenu;

  // Full: user card with profile details
  const fullCard = (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-quill-accent-2 text-xs font-bold uppercase text-white">
          {userInitial}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium leading-tight text-quill-text">
            {session.user.name ?? session.user.email?.split("@")[0] ?? t("User")}
          </p>
          <p className="truncate text-[11px] leading-tight text-quill-muted">{session.user.email}</p>
        </div>
        <Button
          onClick={() => router.push("/settings")}
          title={t("Settings")}
          variant="ghost"
          size="sm"
          className="shrink-0 p-1.5 text-quill-muted hover:text-quill-text"
        >
          <Cog6ToothIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
        <Button
          onClick={handleSignOut}
          title={t("Sign out")}
          variant="ghost"
          size="sm"
          className="shrink-0 p-1.5 text-quill-muted hover:text-quill-accent-2"
        >
          <ArrowRightStartOnRectangleIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );

  if (!compact) return fullCard;

  return (
    <>
      <div className="lg:hidden">{compactMenu}</div>
      <div className="hidden lg:block">{fullCard}</div>
    </>
  );
}
