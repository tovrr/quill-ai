import { cookies } from "next/headers";
import { FR } from "@/lib/i18n/fr";
import { LOCALE_COOKIE, parseLocale, translate, type Locale, type Messages, type Translate } from "@/lib/i18n/translate";

/** The language of the request, with its texts. `messages` is null in English: nothing more to send. */
export async function getLocaleMessages(): Promise<{ locale: Locale; messages: Messages | null }> {
  const locale = parseLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return { locale, messages: locale === "fr" ? FR : null };
}

/** For server components; client components use `useT`. */
export async function getTranslator(): Promise<{ locale: Locale; t: Translate }> {
  const { locale, messages } = await getLocaleMessages();
  return { locale, t: (message, values) => translate(messages, message, values) };
}
