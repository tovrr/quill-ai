import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { db } from "@/db";
import { pushSubscriptions, sessions } from "@/db/schema";
import type { Locale } from "@/lib/i18n/translate";
import type { PushTarget } from "@/lib/push/web-push";

/** Devices alerted at once; the newest ones first. */
const MAX_DEVICES = 10;

const ownEndpoint = (endpoint: string, userId: string) =>
  and(
    eq(pushSubscriptions.endpoint, endpoint),
    inArray(pushSubscriptions.sessionId, db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId))),
  );

/** A browser has one address: whoever turns the alerts on there last gets them, and nobody else. */
export async function savePushSubscription(target: PushTarget, sessionId: string, locale: Locale): Promise<void> {
  const row = { sessionId, p256dh: target.p256dh, auth: target.auth, locale, createdAt: new Date() };
  await db
    .insert(pushSubscriptions)
    .values({ endpoint: target.endpoint, ...row })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: row });
}

/**
 * Whether this browser shows the alerts of this user. Also ties it to the session in use, so that its
 * end ends the alerts, and keeps the language of its alerts up to date.
 */
export async function refreshPushSubscription(endpoint: string, userId: string, sessionId: string, locale: Locale): Promise<boolean> {
  const rows = await db
    .update(pushSubscriptions)
    .set({ sessionId, locale })
    .where(ownEndpoint(endpoint, userId))
    .returning({ endpoint: pushSubscriptions.endpoint });
  return rows.length > 0;
}

export async function deletePushSubscription(endpoint: string, userId: string): Promise<void> {
  await db.delete(pushSubscriptions).where(ownEndpoint(endpoint, userId));
}

/** The browser no longer takes alerts: its push service said so. */
export async function forgetPushEndpoint(endpoint: string): Promise<void> {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
}

/** The devices of a user, without those whose session has ended or expired. */
export async function listPushTargets(userId: string): Promise<(PushTarget & { locale: Locale })[]> {
  return db
    .select({
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
      locale: pushSubscriptions.locale,
    })
    .from(pushSubscriptions)
    .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
    .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())))
    .orderBy(desc(pushSubscriptions.createdAt))
    .limit(MAX_DEVICES);
}
