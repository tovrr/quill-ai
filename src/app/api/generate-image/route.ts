import { google } from "@ai-sdk/google";
import { generateImage } from "ai";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import {
  buildRateLimitHeaders,
  createApiRequestContext,
  logApiCompletion,
  logApiStart,
} from "@/lib/observability/logging";
import { recordModelUsage } from "@/lib/observability/metrics";
import { IMAGE_MODEL_ID } from "@/lib/chat/image-model";
import { checkDollarBudget, startOfUtcDay } from "@/lib/chat/cost-budgets";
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
            ? `You've used your ${userLimit.perDay} free images today. Upgrade to Pro for ${IMAGE_LIMITS.pro.perDay} images/day.`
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
    logApiCompletion(requestContext, { status: 429, error: "rate_limit" });
    return jsonResponse({ error: "Too many image requests. Please retry shortly." }, 429, headers);
  }

  const parsed = await readJsonBody<{ prompt?: unknown }>(req);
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

  const modelId = IMAGE_MODEL_ID;
  const costCheck = await checkDollarBudget(
    sessionData.user.id,
    userTier,
    estimateImageCostUsd({ provider: "google", model: modelId, imageCount: 1 }),
  );
  if (!costCheck.allowed) {
    logApiCompletion(requestContext, { status: 429, error: "cost_budget_exceeded" });
    return jsonResponse(
      // No amounts: the caps are internal.
      { error: "Monthly usage limit reached", message: costCheck.reason },
      429,
      { "x-request-id": requestContext.requestId },
    );
  }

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
      route: "/api/generate-image",
      feature: "image",
      budgetTier: userTier,
      provider: "google",
      model: modelId,
      imageCount: 1,
      usage,
      providerMetadata,
    });

    logApiCompletion(requestContext, { status: 200 });
    return new Response(
      JSON.stringify({
        url: `data:${image.mediaType};base64,${image.base64}`,
        mediaType: image.mediaType,
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "x-request-id": requestContext.requestId,
        },
      },
    );
  } catch (error) {
    console.error("Image generation error:", error);
    const message = error instanceof Error ? error.message : "Failed to generate image";
    logApiCompletion(requestContext, { status: 500, error: message });
    return jsonResponse({ error: message }, 500, {
      "x-request-id": requestContext.requestId,
    });
  }
}
