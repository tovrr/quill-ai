import { eq } from "drizzle-orm";
import { db } from "@/db";
import { proSaleNotices } from "@/db/schema";
import type { Locale } from "@/lib/i18n/translate";

export async function hasProSaleNotice(userId: string): Promise<boolean> {
  const rows = await db.select({ userId: proSaleNotices.userId }).from(proSaleNotices).where(eq(proSaleNotices.userId, userId));
  return rows.length > 0;
}

/** Asking twice keeps the first date, and the language of the last request. */
export async function saveProSaleNotice(userId: string, locale: Locale): Promise<void> {
  await db
    .insert(proSaleNotices)
    .values({ userId, locale, createdAt: new Date() })
    .onConflictDoUpdate({ target: proSaleNotices.userId, set: { locale } });
}

/** Also to be called once the email is sent: the privacy page says that the request is then deleted. */
export async function deleteProSaleNotice(userId: string): Promise<void> {
  await db.delete(proSaleNotices).where(eq(proSaleNotices.userId, userId));
}
