/**
 * POST /api/cli/chat
 *
 * Lightweight streaming chat endpoint for the Quill CLI.
 * Auth: Authorization: Bearer <NIRLO_CLI_KEY>
 * Body: { messages: [{role, content}][], mode?: "fast"|"thinking"|"advanced" }
 * Response: text/event-stream — NDJSON SSE events:
 *   data: {"type":"text","delta":"..."}
 *   data: {"type":"done","usage":{...}}
 *   data: {"type":"error","message":"...","incomplete":"length"|"content-filter"|"error"}
 * A cut answer ends with `error`, never `done`, so older CLIs do not take it for a whole one.
 */

import { streamText, stepCountIs } from "ai";
import { NextRequest, NextResponse } from "next/server";
import { resolveModelForMode, type ChatMode } from "@/lib/chat/model-selection";
import { estimateCallCostUsd, releaseBudget, reserveCliDollarBudget } from "@/lib/chat/budget-reservations";
import { CLI_ROUTE } from "@/lib/chat/cost-budgets";
import { finishAfterDisconnect } from "@/lib/chat/finish-after-disconnect";
import { recordModelUsage } from "@/lib/observability/metrics";
import { CLI_INCOMPLETE_TEXT, incompleteReason, logIncompleteAnswer } from "@/lib/agent/incomplete-answer";
import { describeErrorForLog } from "@/lib/autopilot/errors";

export const runtime = "nodejs";
export const maxDuration = 60;

// QUILL_CLI_KEY is the former name, still accepted.
const CLI_KEY = process.env.NIRLO_CLI_KEY || process.env.QUILL_CLI_KEY;

type MessageInput = { role: "user" | "assistant"; content: string };

function sendSSE(controller: ReadableStreamDefaultController, payload: unknown) {
  const encoder = new TextEncoder();
  controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
}

export async function POST(req: NextRequest) {
  if (!CLI_KEY) {
    return NextResponse.json(
      { error: "CLI key not configured on server (set NIRLO_CLI_KEY env var)" },
      { status: 503 },
    );
  }

  const authHeader = req.headers.get("authorization") ?? "";
  if (authHeader !== `Bearer ${CLI_KEY}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let messages: MessageInput[];
  let mode: ChatMode;

  try {
    const body = await req.json();
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      throw new Error("messages must be a non-empty array");
    }
    messages = body.messages.map((m: { role: string; content: string }) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content ?? ""),
    }));
    const rawMode = body.mode ?? "fast";
    mode = (["fast", "thinking", "advanced"] as const).includes(rawMode) ? rawMode : "fast";
  } catch (e) {
    return NextResponse.json({ error: `Invalid request: ${String(e)}` }, { status: 400 });
  }

  let resolved: Awaited<ReturnType<typeof resolveModelForMode>>;
  try {
    resolved = await resolveModelForMode(mode, false);
  } catch (e) {
    return NextResponse.json({ error: `Model resolution failed: ${String(e)}` }, { status: 503 });
  }

  // Monthly dollar budget of the CLI (cost-budgets.ts), on a rough estimate of the prompt.
  const costCheck = await reserveCliDollarBudget(
    estimateCallCostUsd({
      provider: resolved.provider,
      model: resolved.modelId,
      mode,
      inputTokens: Math.ceil(JSON.stringify(messages).length / 4),
    }),
  );
  if (!costCheck.allowed) {
    // No amounts: the caps are internal.
    return NextResponse.json({ error: costCheck.reason }, { status: 429 });
  }

  const result = streamText({
    model: resolved.model,
    system:
      "You are Nirlo, a personal AI assistant. Respond concisely and helpfully. " +
      "You are running in a terminal — avoid markdown formatting unless the user asks for it. " +
      "Use plain text. Code blocks are acceptable.",
    messages,
    stopWhen: stepCountIs(1),
  });

  // Held until recordModelUsage takes it over.
  let held = costCheck.reservation;
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const delta of result.textStream) {
          sendSSE(controller, { type: "text", delta });
        }
        // Both reject when the call failed before any output; textStream itself does not throw.
        const finishReason = await Promise.resolve(result.finishReason).catch(() => undefined);
        const usage = await Promise.resolve(result.usage).catch(() => undefined);
        await recordModelUsage({
          route: CLI_ROUTE,
          feature: "chat",
          mode,
          provider: resolved.provider,
          model: resolved.modelId,
          usage,
          reservation: costCheck.reservation,
        });
        held = null;
        const cut = incompleteReason({ finishReason });
        if (cut) {
          const incomplete = cut === "step-limit" ? "error" : cut;
          logIncompleteAnswer({
            source: "cli",
            reason: incomplete,
            provider: resolved.provider,
            model: resolved.modelId,
          });
          sendSSE(controller, { type: "error", message: CLI_INCOMPLETE_TEXT[incomplete], incomplete });
        } else {
          sendSSE(controller, { type: "done", usage });
        }
      } catch (e) {
        await releaseBudget(held);
        console.error(JSON.stringify({ event: "cli.chat.failed", ...describeErrorForLog(e) }));
        sendSSE(controller, { type: "error", message: CLI_INCOMPLETE_TEXT.error, incomplete: "error" });
      } finally {
        controller.close();
      }
    },
  });

  // Stopped from the terminal, the answer still ends here and its cost is saved.
  return new Response(finishAfterDisconnect(stream), {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
