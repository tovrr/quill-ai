import { NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { createChat, deleteChatByUserId, saveMessage } from "@/lib/data/db-helpers";
import { refuseWrite, retryHeaders } from "@/lib/data/write-limits";
import { parseLocale } from "@/lib/i18n/translate";
import { errorForLog } from "@/lib/observability/error-reporting";
import { createApiRequestContext, logApiCompletion, logApiStart, withRequestHeaders } from "@/lib/observability/logging";
import { readJsonBody } from "@/lib/observability/read-json-body";
import { findTheme, parseThemeValues } from "@/lib/themes/catalog";
import { themeConversation } from "@/lib/themes/render";

export const dynamic = "force-dynamic";

/** Opens a trade theme in a new conversation of the account. The page is made here, without any AI. */
export async function POST(req: Request) {
  const context = createApiRequestContext(req, "/api/themes/open");
  logApiStart(context);
  const answer = (status: number, body: object, error?: string, headers?: Record<string, string>) => {
    logApiCompletion(context, { status, error });
    return withRequestHeaders(NextResponse.json(body, { status, headers }), context.requestId);
  };

  try {
    const session = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
    if (!session?.user?.id) return answer(401, { error: "Unauthorized" }, "unauthorized");
    const userId = session.user.id;
    context.userId = userId;

    const read = await readJsonBody<{ theme?: unknown; values?: unknown; locale?: unknown }>(req);
    if (!read.ok) return answer(read.status, { error: read.message }, read.error);
    const theme = findTheme(read.body.theme);
    const values = parseThemeValues(read.body.values);
    if (!theme || !values) return answer(400, { error: "Invalid theme" }, "invalid_theme");

    const refusal = await refuseWrite("themeOpen", userId, values);
    if (refusal) return answer(refusal.status, { error: refusal.error }, "theme_limit", retryHeaders(refusal));

    const locale = parseLocale(typeof read.body.locale === "string" ? read.body.locale : undefined);
    const conversation = themeConversation(theme, values, locale);
    const chat = await createChat(userId, conversation.title);
    try {
      await saveMessage({ chatId: chat.id, role: "user", content: conversation.request });
      await saveMessage({ chatId: chat.id, role: "assistant", content: conversation.answer });
    } catch (error) {
      // The chat made just above has no site in it: it must not stay in the account.
      await deleteChatByUserId(chat.id, userId).catch(() => false);
      throw error;
    }
    return answer(200, { chatId: chat.id });
  } catch (error) {
    console.error("[themes/open] not opened:", errorForLog(error));
    return answer(500, { error: "Failed to open the theme" }, "theme_open_failed");
  }
}
