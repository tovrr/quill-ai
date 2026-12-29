import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { deletePushSubscription, refreshPushSubscription, savePushSubscription } from "@/lib/data/push-subscriptions";
import { getLocaleMessages } from "@/lib/i18n/server";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import { scheduleAlert, WELCOME_ALERT } from "@/lib/push/alerts";
import { arePushKeys, isPushEndpoint, pushPublicKey } from "@/lib/push/web-push";

export const dynamic = "force-dynamic";

const TURNED_ON_PER_DAY = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const deviceSchema = z.object({ endpoint: z.string().max(1000).refine(isPushEndpoint) });
const subscriptionSchema = deviceSchema
  .extend({ keys: z.object({ p256dh: z.string().max(100), auth: z.string().max(40) }) })
  .refine(({ keys }) => arePushKeys(keys.p256dh, keys.auth));

type SignedIn = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

/** Runs `task` for a signed-in user with a valid body. Alerts are an extra: a failure answers 503. */
async function answer<T>(request: Request, schema: z.ZodType<T>, task: (body: T, signedIn: SignedIn) => Promise<NextResponse>) {
  const signedIn = await auth.api.getSession({ headers: await headers() }).catch(() => null);
  if (!signedIn?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid device" }, { status: 422 });
  try {
    return await task(body.data, signedIn);
  } catch (error) {
    console.warn(JSON.stringify({ event: "push.device_failed", error: error instanceof Error ? error.name : "unknown" }));
    return NextResponse.json({ error: "Alerts are not available" }, { status: 503 });
  }
}

/** The key a browser needs before it can ask its push service for an address. It is public. */
export function GET() {
  return NextResponse.json({ key: pushPublicKey() });
}

/** Turns the alerts on for this browser, until this session ends. */
export function POST(request: Request) {
  return answer(request, subscriptionSchema, async ({ endpoint, keys }, { user, session }) => {
    const limit = await checkRateLimit({ key: `push-devices:${user.id}`, max: TURNED_ON_PER_DAY, windowMs: DAY_MS });
    if (!limit.allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    await savePushSubscription({ endpoint, ...keys }, session.id, (await getLocaleMessages()).locale);
    scheduleAlert(user.id, WELCOME_ALERT);
    return NextResponse.json({ on: true });
  });
}

/** Whether this browser shows the alerts of this user, from now on until this session ends. */
export function PATCH(request: Request) {
  return answer(request, deviceSchema, async ({ endpoint }, { user, session }) =>
    NextResponse.json({ on: await refreshPushSubscription(endpoint, user.id, session.id, (await getLocaleMessages()).locale) }),
  );
}

export function DELETE(request: Request) {
  return answer(request, deviceSchema, async ({ endpoint }, { user }) => {
    await deletePushSubscription(endpoint, user.id);
    return NextResponse.json({ on: false });
  });
}
