import { after } from "next/server";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { resolveUserEntitlements } from "@/lib/auth/entitlements";
import { AUTO_RUN_ENABLED, AUTO_RUN_REFUSED_TEXT } from "@/lib/builder/auto-run";
import { extractPageImages } from "@/lib/builder/page-images-server";
import { runWithPreviewLimits } from "@/lib/execution/limits";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import { allowPreviewHost } from "@/lib/execution/next-preview";
import {
  createPreviewSandbox,
  isPreviewSandboxAvailable,
  previewProjectKey,
  stopOlderPreviews,
  stopPreview,
  E2B_PREVIEW_TEMPLATES,
} from "@/lib/execution/service";

// Preview sandbox boot can take 30–60 s (npm install + dev server start)
export const maxDuration = 90;

const START_COMMAND = "npm install --legacy-peer-deps && npm run dev";
const PORT = 3000;
/** Install and first compile, within maxDuration with room to start and stop the sandbox. */
const READY_TIMEOUT_MS = 70_000;
const MAX_TOTAL_BYTES = 4_000_000;

function jsonResponse(payload: Record<string, unknown>, status: number, headers?: HeadersInit) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/**
 * POST /api/sandbox/preview
 *
 * Spin up an E2B preview sandbox for a builder artifact and return a live URL.
 *
 * Body:
 *   artifactType  "nextjs-bundle" | "node"
 *   files         Record<string, string>  — path → file content
 *   chatId        the chat of the project: its older preview is stopped once this one is ready
 *   auto          true when the screen starts it by itself: paid accounts only
 *
 * The start command and the port are fixed by the server.
 */
export async function POST(req: Request) {
  // Auth gate — preview sandboxes are paid infrastructure
  let userId: string;
  let email: string;
  try {
    const session = await auth.api.getSession({ headers: await nextHeaders() });
    if (!session?.user?.id) {
      return jsonResponse({ error: "Authentication required." }, 401);
    }
    userId = session.user.id;
    email = session.user.email ?? "";
  } catch {
    return jsonResponse({ error: "Authentication required." }, 401);
  }

  if (!isPreviewSandboxAvailable()) {
    return jsonResponse({ error: "Live preview sandboxes are not enabled on this server." }, 503);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const artifactType = typeof body.artifactType === "string" ? body.artifactType : null;
  const files =
    body.files && typeof body.files === "object" && !Array.isArray(body.files)
      ? (body.files as Record<string, string>)
      : null;

  if (!artifactType) {
    return jsonResponse({ error: "Missing 'artifactType' field." }, 400);
  }

  const supportedTypes = Object.keys(E2B_PREVIEW_TEMPLATES);
  if (!supportedTypes.includes(artifactType)) {
    return jsonResponse(
      {
        error: `Unsupported artifactType '${artifactType}'. Supported: ${supportedTypes.join(", ")}`,
      },
      400,
    );
  }

  if (!files || Object.keys(files).length === 0) {
    return jsonResponse({ error: "Missing or empty 'files' field." }, 400);
  }

  // Validate file count and content types to prevent abuse
  if (Object.keys(files).length > 200) {
    return jsonResponse({ error: "Too many files (max 200)." }, 400);
  }

  const invalidFile = Object.entries(files).find(
    ([, v]) => typeof v !== "string",
  );
  if (invalidFile) {
    return jsonResponse(
      { error: `File value for '${invalidFile[0]}' must be a string.` },
      400,
    );
  }

  const totalBytes = Object.values(files).reduce((sum, content) => sum + Buffer.byteLength(content, "utf8"), 0);
  if (totalBytes > MAX_TOTAL_BYTES) {
    return jsonResponse({ error: "Files are too large (max 4 MB in total)." }, 400);
  }

  const { canUsePaidModes } = await resolveUserEntitlements({ userId, email });
  if (body.auto === true && !(AUTO_RUN_ENABLED && canUsePaidModes)) {
    return jsonResponse({ error: AUTO_RUN_REFUSED_TEXT }, 403);
  }

  const template = E2B_PREVIEW_TEMPLATES[artifactType as keyof typeof E2B_PREVIEW_TEMPLATES];

  const projectKey = previewProjectKey(userId, body.chatId);
  const limited = await runWithPreviewLimits(userId, canUsePaidModes, async (useQuota) => {
    const page = await extractPageImages(files, { userId, chatId: body.chatId, isApp: true });
    return createPreviewSandbox({
      template,
      files: page.files,
      images: page.images,
      prepareFiles: artifactType === "nextjs-bundle" ? allowPreviewHost : undefined,
      startCommand: START_COMMAND,
      port: PORT,
      readyTimeoutMs: READY_TIMEOUT_MS,
      projectKey,
      onMachine: useQuota,
    });
  });
  if (!limited.ok) {
    return jsonResponse({ error: limited.message }, 429, { "retry-after": String(limited.retryAfterSeconds) });
  }
  const { result } = limited;

  console.info("[sandbox/preview]", {
    userId,
    artifactType,
    template,
    ok: result.ok,
    sbxId: result.sbxId ?? null,
    isBusy: result.isBusy === true,
    error: result.detail ?? result.error ?? null,
  });

  if (result.isBusy) return jsonResponse({ error: result.error }, 503, { "retry-after": "60" });
  if (!result.ok) {
    return jsonResponse({ error: result.error ?? "Preview sandbox failed.", codeError: result.codeError }, 502);
  }

  const { sbxId } = result;
  if (projectKey && sbxId) after(() => stopOlderPreviews(projectKey, sbxId));
  return jsonResponse({ sbxId, previewUrl: result.previewUrl }, 200);
}

/**
 * DELETE /api/sandbox/preview
 *
 * Stops a preview that its user closed. Body: `sbxId`, from the answer of POST, and `chatId`.
 * Answers 204 whether it still ran or not, and for the preview of someone else, which goes on.
 */
export async function DELETE(req: Request) {
  const session = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  const userId = session?.user?.id;
  if (!userId) return jsonResponse({ error: "Authentication required." }, 401);

  const body = (await req.json().catch(() => null)) as { sbxId?: unknown; chatId?: unknown } | null;
  const projectKey = previewProjectKey(userId, body?.chatId);
  const sbxId = body?.sbxId;
  if (!projectKey || typeof sbxId !== "string" || !/^[\w-]{1,100}$/.test(sbxId)) {
    return jsonResponse({ error: "Missing 'sbxId' or 'chatId' field." }, 400);
  }

  const pace = await checkRateLimit({ key: `sandbox:preview:stop:user:${userId}`, max: 30, windowMs: 60_000 });
  if (!pace.allowed) {
    return jsonResponse({ error: "Too many requests. Please retry shortly." }, 429, {
      "retry-after": String(pace.retryAfterSeconds),
    });
  }

  await stopPreview(projectKey, sbxId);
  return new Response(null, { status: 204 });
}
