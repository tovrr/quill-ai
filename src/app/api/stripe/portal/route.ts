import { errorForLog } from "@/lib/observability/error-reporting";
import { NextRequest, NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { getUserEntitlementByUserId } from "@/lib/data/db-helpers";
import { stripeClient } from "@/lib/stripe/client";

export async function GET(req: NextRequest) {
  try {
    const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
    if (!sessionData?.user?.id) {
      const loginUrl = new URL("/login", req.nextUrl.origin);
      loginUrl.searchParams.set("callbackUrl", "/settings");
      return NextResponse.redirect(loginUrl);
    }

    const entitlement = await getUserEntitlementByUserId(sessionData.user.id);
    const customerId = entitlement?.stripeCustomerId;

    if (!customerId) {
      return NextResponse.redirect(new URL("/settings?billing=missing", req.nextUrl.origin));
    }

    const portalSession = await stripeClient.createPortalSession({
      customerId,
      returnUrl: `${req.nextUrl.origin}/settings`,
    });

    return NextResponse.redirect(portalSession.url);
  } catch (error) {
    // A customer id saved in another Stripe mode (test vs live) or deleted in Stripe no longer
    // exists: treat it like no billing account rather than a server error.
    if ((error as { code?: string } | null)?.code === "resource_missing") {
      return NextResponse.redirect(new URL("/settings?billing=missing", req.nextUrl.origin));
    }
    console.error("Billing portal route error:", errorForLog(error));
    return NextResponse.redirect(new URL("/settings?billing=error", req.nextUrl.origin));
  }
}
