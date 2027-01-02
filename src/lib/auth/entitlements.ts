import { canSendAccountLinks } from "@/lib/auth/base-url";
import { trialUsedKey } from "@/lib/auth/trial-used";
import { createUserEntitlement, getConfirmedEmailByUserId, getUserEntitlementByUserId, isTrialUsed, updateUserEntitlement } from "@/lib/data/db-helpers";
import { errorForLog } from "@/lib/observability/error-reporting";

type ResolvedEntitlement = {
  canUsePaidModes: boolean;
  planLabel: string;
  source: "env" | "db";
  trialEndsAt?: string;
  trialDaysLeft?: number;
  /** The free trial waits for the address to be confirmed. */
  confirmEmail?: true;
  /** The free trial is over, and nothing was bought since. */
  trialEnded?: true;
  /** This address has already had its free trial. */
  trialUsed?: true;
};

function parseCsvEnv(value: string | undefined): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean),
  );
}

function getTrialDays(): number {
  const parsed = Number(process.env.PAID_TRIAL_DAYS ?? "7");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 7;
}

function strictEntitlementsEnabled(): boolean {
  return process.env.ENTITLEMENTS_STRICT_MODE === "true";
}

/** The accounts that the server's settings name, in lower case. */
export function listedPaidAccounts(): { ids: string[]; emails: string[] } {
  return { ids: [...parseCsvEnv(process.env.PAID_USER_IDS)], emails: [...parseCsvEnv(process.env.PAID_USER_EMAILS)] };
}

/**
 * Whether the server's settings name this account (PAID_USER_IDS, PAID_USER_EMAILS). An address
 * counts only once the account has confirmed it. With `email`, the account is read only when that
 * address is on the list. ALLOW_ALL_AUTH_MODES names nobody: it opens the modes, not Pro's budget.
 */
export async function isListedAsPaid(userId: string, email?: string): Promise<boolean> {
  if (parseCsvEnv(process.env.PAID_USER_IDS).has(userId.toLowerCase())) return true;
  const paidUserEmails = parseCsvEnv(process.env.PAID_USER_EMAILS);
  if (paidUserEmails.size === 0) return false;
  if (email !== undefined && !paidUserEmails.has(email.toLowerCase())) return false;
  const confirmed = await getConfirmedEmailByUserId(userId);
  return confirmed !== null && paidUserEmails.has(confirmed.toLowerCase());
}

export async function resolveUserEntitlements(input: { userId: string; email?: string }): Promise<ResolvedEntitlement> {
  const now = new Date();
  const trialDays = getTrialDays();

  try {
    if (process.env.ALLOW_ALL_AUTH_MODES === "true" || (await isListedAsPaid(input.userId, input.email ?? ""))) {
      return { canUsePaidModes: true, planLabel: "Paid access", source: "env" };
    }

    let record = await getUserEntitlementByUserId(input.userId);

    if (!record) {
      // When no link can be sent, nobody could confirm: every address then counts as confirmed.
      const address = canSendAccountLinks() ? await getConfirmedEmailByUserId(input.userId) : (input.email ?? "");
      if (address === null) {
        return { canUsePaidModes: false, planLabel: "Free", source: "db", confirmEmail: true };
      }

      const trialUsed = address !== "" && (await isTrialUsed(trialUsedKey(address)));
      const trialEndsAt = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
      try {
        record = await createUserEntitlement(
          trialUsed
            ? { userId: input.userId, plan: "free", status: "expired" }
            : { userId: input.userId, plan: "trial", status: "active", trialStartedAt: now, trialEndsAt },
        );
      } catch {
        // Concurrent first-request race: another request may have created it.
        record = await getUserEntitlementByUserId(input.userId);
      }
    }

    if (!record) {
      return {
        canUsePaidModes: false,
        planLabel: "Free",
        source: "db",
      };
    }

    if ((record.plan === "pro" || record.plan === "team") && record.status === "active") {
      return {
        canUsePaidModes: true,
        planLabel: record.plan === "team" ? "Team" : "Pro",
        source: "db",
      };
    }

    if (record.plan === "trial" && record.status === "active" && record.trialEndsAt) {
      const msLeft = record.trialEndsAt.getTime() - now.getTime();
      const daysLeft = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));

      if (msLeft > 0) {
        return {
          canUsePaidModes: true,
          planLabel: `Trial (${daysLeft}d left)`,
          source: "db",
          trialEndsAt: record.trialEndsAt.toISOString(),
          trialDaysLeft: daysLeft,
        };
      }

      const downgraded = await updateUserEntitlement(input.userId, {
        plan: "free",
        status: "expired",
      });

      return {
        canUsePaidModes: false,
        planLabel: downgraded?.status === "expired" ? "Free (trial ended)" : "Free",
        source: "db",
        trialEnded: true,
      };
    }

    if (record.plan === "free" && record.status === "expired" && record.trialStartedAt === null) {
      return { canUsePaidModes: false, planLabel: "Free", source: "db", trialUsed: true };
    }

    return {
      canUsePaidModes: false,
      planLabel: record.status === "expired" ? "Free (trial ended)" : "Free",
      source: "db",
      trialEndsAt: record.trialEndsAt?.toISOString(),
      ...(record.plan === "free" && record.status === "expired" ? { trialEnded: true as const } : {}),
    };
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "entitlements.resolve.failed",
        userId: input.userId,
        strict: strictEntitlementsEnabled(),
        message: errorForLog(error),
      }),
    );

    if (strictEntitlementsEnabled()) {
      return {
        canUsePaidModes: false,
        planLabel: "Free (entitlements unavailable)",
        source: "env",
      };
    }

    // Non-strict mode fallback for migration windows.
    return { canUsePaidModes: false, planLabel: "Free", source: "env" };
  }
}
