import { errorForLog } from "@/lib/observability/error-reporting";
import { google } from "@ai-sdk/google";
import { generateImage } from "ai";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import {
  buildRateLimitHeaders,
  createApiRequestContext,
  logApiCompletion,
  logApiStart,
} from "@/lib/observability/logging";
import { recordModelUsage } from "@/lib/observability/metrics";
import { fitImageForResponse } from "@/lib/chat/fit-image";
import { IMAGE_MODEL_ID } from "@/lib/chat/image-model";
import {
  IMAGE_FAILED_TEXT,
  IMAGE_NOT_KEPT_TEXT,
  IMAGE_NOT_SAVED_TEXT,
  IMAGE_TOO_LARGE_TEXT,
  SAVED_IMAGE_LIMITS,
  generatedImageMarkdown,
  isValidChatId,
  maxStoredImageBytes,
  newGeneratedImageRowId,
  savedImageLimitText,
} from "@/lib/chat/generated-images";
import {
  countSavedImages,
  createChat,
  getChatById,
  getStoredFileBytes,
  saveGeneratedImage,
  saveMessage,
} from "@/lib/data/db-helpers";
import { releaseBudget, reserveDollarBudget } from "@/lib/chat/budget-reservations";
import { startOfUtcDay } from "@/lib/chat/cost-budgets";
import { estimateImageCostUsd } from "@/lib/observability/model-prices";
import { readJsonBody } from "@/lib/observability/read-json-body";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { db } from "@/db";
import { and, eq, gte, sql } from "drizzle-orm";
import { modelUsageEvents } from "@/db/schema";

export const maxDuration = 60;

function jsonResponse(payload: Record<string, unknown>, status: number, headers?: HeadersInit) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

export async function POST(req: Request) {
  const requestContext = createApiRequestContext(req, "/api/generate-image");
  // Image generation is a paid-tier feature — require authentication
  const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  if (!sessionData?.user?.id) {
    logApiStart(requestContext);
    logApiCompletion(requestContext, { status: 401, error: "auth_required" });
    return jsonResponse({ error: "Authentication required" }, 401, {
      "x-request-id": requestContext.requestId,
    });
  }

  requestContext.userId = sessionData.user.id;
  logApiStart(requestContext);

  // Check daily image limits (cost control)
  const IMAGE_LIMITS = {
    free: { perDay: 5, perMinute: 2 },
    pro: { perDay: 50, perMinute: 6 },
  };

  const entitlement = await resolveUserEntitlements({
    userId: sessionData.user.id,
    email: sessionData.user.email ?? undefined,
  });
  const userTier: "free" | "pro" = entitlement.canUsePaidModes ? "pro" : "free";
  const userLimit = IMAGE_LIMITS[userTier];

  const [dailyImageCount] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(modelUsageEvents)
    .where(
      and(
        eq(modelUsageEvents.userId, sessionData.user.id),
        eq(modelUsageEvents.feature, "image"),
        gte(modelUsageEvents.createdAt, startOfUtcDay()),
      ),
    );

  const imagesToday = Number(dailyImageCount?.count ?? 0);

  if (imagesToday >= userLimit.perDay) {
    logApiCompletion(requestContext, { status: 429, error: "daily_image_limit_reached" });
    return jsonResponse(
      {
        error: "Daily image limit reached",
        message:
          userTier === "free"
            ? `You've used your ${userLimit.perDay} free images today. Try again tomorrow.`
            : "You've reached your daily limit. Try again tomorrow.",
        usage: { today: imagesToday, limit: userLimit.perDay },
      },
      429,
      { "x-request-id": requestContext.requestId },
    );
  }

  const perMinute = Number(process.env.API_IMAGE_REQUESTS_PER_MINUTE ?? String(userLimit.perMinute));
  const rateLimit = await checkRateLimit({
    key: `image:user:${sessionData.user.id}`,
    max: perMinute,
    windowMs: 60_000,
  });

  if (!rateLimit.allowed) {
    const headers = buildRateLimitHeaders({
      requestId: requestContext.requestId,
      limit: rateLimit.limit,
      remaining: rateLimit.remaining,
      retryAfterSeconds: rateLimit.retryAfterSeconds,
    });
    if (rateLimit.unavailable) {
      logApiCompletion(requestContext, { status: 503, error: "rate_limit_unavailable" });
      return jsonResponse({ error: LIMIT_UNAVAILABLE_MESSAGE }, 503, headers);
    }
    logApiCompletion(requestContext, { status: 429, error: "rate_limit" });
    return jsonResponse({ error: "Too many image requests. Please retry shortly." }, 429, headers);
  }

  const parsed = await readJsonBody<{ prompt?: unknown; chatId?: unknown }>(req);
  if (!parsed.ok) {
    logApiCompletion(requestContext, { status: parsed.status, error: parsed.error });
    return jsonResponse({ error: parsed.message }, parsed.status, { "x-request-id": requestContext.requestId });
  }
  const { prompt } = parsed.body;

  if (!prompt || typeof prompt !== "string") {
    logApiCompletion(requestContext, { status: 400, error: "prompt_required" });
    return jsonResponse({ error: "Prompt is required" }, 400, {
      "x-request-id": requestContext.requestId,
    });
  }

  // A page loaded before this field existed sends no chat id: its image goes to a new conversation.
  const requestedChatId = parsed.body.chatId;
  if (requestedChatId !== undefined && !isValidChatId(requestedChatId)) {
    logApiCompletion(requestContext, { status: 400, error: "invalid_chat_id" });
    return jsonResponse({ error: "Invalid conversation id" }, 400, { "x-request-id": requestContext.requestId });
  }
  const chatId = requestedChatId ?? crypto.randomUUID();
  const existingChat = requestedChatId ? await getChatById(chatId) : undefined;
  if (existingChat && existingChat.userId !== sessionData.user.id) {
    logApiCompletion(requestContext, { status: 403, error: "chat_forbidden" });
    return jsonResponse({ error: "You do not have access to this chat." }, 403, {
      "x-request-id": requestContext.requestId,
    });
  }

  const savedImageLimit = SAVED_IMAGE_LIMITS[userTier];
  if ((await countSavedImages(sessionData.user.id)) >= savedImageLimit) {
    logApiCompletion(requestContext, { status: 429, error: "saved_image_limit_reached" });
    return jsonResponse({ error: savedImageLimitText(savedImageLimit) }, 429, {
      "x-request-id": requestContext.requestId,
    });
  }

  const modelId = IMAGE_MODEL_ID;
  const costCheck = await reserveDollarBudget(
    sessionData.user.id,
    userTier,
    estimateImageCostUsd({ provider: "google", model: modelId, imageCount: 1 }),
  );
  if (!costCheck.allowed) {
    logApiCompletion(requestContext, { status: 429, error: costCheck.siteLimit ? "site_daily_budget_reached" : "cost_budget_exceeded" });
    return jsonResponse(
      // No amounts: the caps are internal.
      { error: costCheck.siteLimit ? "Daily limit reached" : "Monthly usage limit reached", message: costCheck.reason },
      429,
      { "x-request-id": requestContext.requestId },
    );
  }

  // Saved before the model runs, like a chat message: the conversation can be reopened even if
  // the image fails.
  try {
    if (!existingChat) await createChat(sessionData.user.id, prompt.trim().slice(0, 60) || "Image", chatId);
    await saveMessage({ id: newGeneratedImageRowId(), chatId, role: "user", content: prompt });
  } catch (error) {
    console.error("[generate-image] could not save the request:", errorForLog(error));
    await releaseBudget(costCheck.reservation);
    logApiCompletion(requestContext, { status: 500, error: "image_request_not_saved" });
    return jsonResponse({ error: IMAGE_FAILED_TEXT }, 500, { "x-request-id": requestContext.requestId });
  }

  const saveNotice = (content: string) =>
    saveMessage({ chatId, role: "assistant", content }).catch((saveError) => {
      console.error("[generate-image] could not save the notice:", errorForLog(saveError));
    });

  try {
    const { image, usage, providerMetadata } = await generateImage({
      model: google.image(modelId),
      prompt,
      aspectRatio: "1:1",
      // The default level is medium, and thinking tokens are billed on top of the image.
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "minimal" } } },
    });

    await recordModelUsage({
      userId: sessionData.user.id,
      chatId,
      route: "/api/generate-image",
      feature: "image",
      budgetTier: userTier,
      reservation: costCheck.reservation,
      provider: "google",
      model: modelId,
      imageCount: 1,
      usage,
      providerMetadata,
    });

    const headers = { "x-request-id": requestContext.requestId };
    const picture = await fitImageForResponse(image);
    if (!picture) {
      logApiCompletion(requestContext, { status: 502, error: "image_too_large" });
      await saveNotice(IMAGE_TOO_LARGE_TEXT);
      return jsonResponse({ error: IMAGE_TOO_LARGE_TEXT }, 502, headers);
    }

    try {
      const storedBytes = await getStoredFileBytes();
      if (storedBytes >= maxStoredImageBytes()) {
        throw new Error(`storage brake, ${storedBytes} bytes of files in the database`);
      }
      const saved = await saveGeneratedImage({ chatId, prompt, ...picture });
      logApiCompletion(requestContext, { status: 200 });
      return jsonResponse({ ...saved, mediaType: picture.mediaType, chatId }, 200, headers);
    } catch (error) {
      // The image is made and counted: show it once rather than lose it.
      console.error("[generate-image] image not saved:", errorForLog(error));
      logApiCompletion(requestContext, { status: 200, error: "image_not_saved" });
      await saveNotice(IMAGE_NOT_KEPT_TEXT);
      // Once only: a second copy of the image would go over the response limit.
      const text = generatedImageMarkdown(prompt, `data:${picture.mediaType};base64,${picture.base64}`);
      return jsonResponse({ text, mediaType: picture.mediaType, chatId, warning: IMAGE_NOT_SAVED_TEXT }, 200, headers);
    }
  } catch (error) {
    console.error("Image generation error:", errorForLog(error));
    const message = error instanceof Error ? error.message : "Failed to generate image";
    logApiCompletion(requestContext, { status: 500, error: message });
    await releaseBudget(costCheck.reservation);
    await saveNotice(IMAGE_FAILED_TEXT);
    // The provider's own message stays in the log.
    return jsonResponse({ error: IMAGE_FAILED_TEXT }, 500, {
      "x-request-id": requestContext.requestId,
    });
  }
}
