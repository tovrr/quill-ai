import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { isWebSearchConfigured } from "@/lib/integrations/web-search";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { getWebSearchQuotaUsage } from "@/lib/chat/web-search-quota";

export const dynamic = "force-dynamic";

export async function GET() {
  const webSearchConfigured = isWebSearchConfigured();

  const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);

  if (!sessionData?.user?.id) {
    return NextResponse.json(
      {
        authenticated: false,
        canUsePaidModes: false,
        planLabel: "Guest",
        canUseWebSearch: false,
        webSearchState: webSearchConfigured ? "auth-required" : "coming-soon",
      },
      { status: 200 }
    );
  }

  const entitlement = await resolveUserEntitlements({
    userId: sessionData.user.id,
    email: sessionData.user.email ?? "",
  });

  // Searches left today, read without using one (same counter as the chat route).
  const webSearchQuota = webSearchConfigured
    ? await getWebSearchQuotaUsage({
        userId: sessionData.user.id,
        hasPaidAccess: entitlement.canUsePaidModes,
      }).catch(() => null)
    : null;

  return NextResponse.json(
    {
      authenticated: true,
      userId: sessionData.user.id,
      email: sessionData.user.email ?? "",
      canUsePaidModes: entitlement.canUsePaidModes,
      planLabel: entitlement.planLabel,
      confirmEmail: entitlement.confirmEmail === true,
      trialEndsAt: entitlement.trialEndsAt,
      trialDaysLeft: entitlement.trialDaysLeft,
      trialEnded: entitlement.trialEnded === true,
      trialUsed: entitlement.trialUsed === true,
      entitlementsSource: entitlement.source,
      canUseWebSearch: webSearchConfigured,
      webSearchState: webSearchConfigured ? "available" : "coming-soon",
      webSearchQuota: webSearchQuota
        ? { limit: webSearchQuota.limit, remaining: webSearchQuota.remaining, resetsInSeconds: webSearchQuota.resetsInSeconds }
        : null,
    },
    { status: 200 }
  );
}
