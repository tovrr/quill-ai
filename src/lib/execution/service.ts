/**
 * Execution Service Abstraction
 *
 * Decouples code execution from deployment context. Supports:
 * - Local Docker (development)
 * - Remote cloud sandbox (E2B, Modal, fly.io)
 *
 * Usage:
 *   const result = await executeCode({ code, language, timeoutMs });
 *   // Works the same whether local or remote
 */

import { createHash } from "node:crypto";
import { PREVIEW_LIFETIME_SECONDS } from "@/lib/builder/auto-run";
import { readServerError } from "@/lib/builder/preview-error";
import { isSandboxEnabled, executeCode as executeLocal } from "./docker";

export type ExecuteCodeRequest = {
  code: string;
  language: string;
  timeoutMs?: number;
};

export type ExecuteCodeResult = {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  error?: string;
};

/** The longest an execution may run, whatever the caller asks. */
export const MAX_EXECUTION_TIMEOUT_MS = 20_000;
const DEFAULT_EXECUTION_TIMEOUT_MS = 15_000;
/** Extra time for the remote service to start and answer. */
const REMOTE_MARGIN_MS = 5_000;

function clampTimeout(timeoutMs: number | undefined): number {
  const requested = timeoutMs && timeoutMs > 0 ? timeoutMs : DEFAULT_EXECUTION_TIMEOUT_MS;
  return Math.min(requested, MAX_EXECUTION_TIMEOUT_MS);
}

// ─── Remote Execution (E2B / Modal / Custom) ─────────────────────

type RemoteExecutionConfig = {
  provider: "e2b" | "modal" | "custom";
  apiKey?: string;
  baseUrl?: string;
  sandboxId?: string;
};

function isRemoteExecutionReady(config: RemoteExecutionConfig): boolean {
  if (config.provider === "e2b") {
    return Boolean(config.apiKey);
  }

  if (config.provider === "modal") {
    return Boolean(config.apiKey && config.baseUrl);
  }

  if (config.provider === "custom") {
    return Boolean(config.baseUrl);
  }

  return false;
}

function getRemoteExecutionConfig(): RemoteExecutionConfig | null {
  const provider = process.env.EXECUTION_SERVICE_PROVIDER;
  if (!provider) return null;

  if (provider === "e2b") {
    return {
      provider: "e2b",
      apiKey: process.env.E2B_API_KEY,
    };
  }

  if (provider === "modal") {
    return {
      provider: "modal",
      apiKey: process.env.MODAL_TOKEN_ID,
      baseUrl: process.env.MODAL_WEBHOOK_URL,
    };
  }

  if (provider === "custom") {
    return {
      provider: "custom",
      baseUrl: process.env.EXECUTION_SERVICE_URL,
      apiKey: process.env.EXECUTION_SERVICE_API_KEY,
    };
  }

  return null;
}

async function executeRemote(request: ExecuteCodeRequest & { timeoutMs: number }, config: RemoteExecutionConfig): Promise<ExecuteCodeResult> {
  if (!config.baseUrl && config.provider !== "e2b" && config.provider !== "modal") {
    return {
      ok: false,
      stdout: "",
      stderr: "",
      exitCode: 1,
      durationMs: 0,
      error: `Remote execution provider '${config.provider}' is not configured (missing baseUrl).`,
    };
  }

  // E2B integration point
  if (config.provider === "e2b") {
    if (!config.apiKey) {
      return {
        ok: false,
        stdout: "",
        stderr: "",
        exitCode: 1,
        durationMs: 0,
        error: "E2B execution requires E2B_API_KEY.",
      };
    }

    try {
      const { Sandbox } = await import("@e2b/code-interpreter");
      const start = Date.now();
      const sandbox = await Sandbox.create({
        apiKey: config.apiKey,
        // The sandbox ends by itself if this instance stops before kill().
        timeoutMs: request.timeoutMs + REMOTE_MARGIN_MS,
        allowInternetAccess: false,
      });
      try {
        const timeoutSec = Math.ceil(request.timeoutMs / 1_000);
        const execution = await sandbox.runCode(request.code, { timeoutMs: timeoutSec * 1_000 });
        const durationMs = Date.now() - start;
        const stdout = execution.logs.stdout.join("");
        const stderr = execution.logs.stderr.join("");
        const exitCode = execution.error ? 1 : 0;
        const errorParts: string[] = [];
        if (execution.error?.value) errorParts.push(execution.error.value);
        if (execution.error?.traceback) errorParts.push(execution.error.traceback);
        return {
          ok: exitCode === 0,
          stdout,
          stderr,
          exitCode,
          durationMs,
          ...(errorParts.length > 0 ? { error: errorParts.join("\n") } : {}),
        };
      } finally {
        await sandbox.kill().catch(() => undefined);
      }
    } catch (err) {
      return {
        ok: false,
        stdout: "",
        stderr: err instanceof Error ? err.message : String(err),
        exitCode: 1,
        durationMs: 0,
        error: "E2B execution failed",
      };
    }
  }

  // Modal integration point
  if (config.provider === "modal") {
    if (!config.apiKey || !config.baseUrl) {
      return {
        ok: false,
        stdout: "",
        stderr: "",
        exitCode: 1,
        durationMs: 0,
        error: "Modal execution requires MODAL_TOKEN_ID and MODAL_WEBHOOK_URL.",
      };
    }

    try {
      const response = await fetch(`${config.baseUrl}/execute`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(request.timeoutMs + REMOTE_MARGIN_MS),
      });

      if (!response.ok) {
        return {
          ok: false,
          stdout: "",
          stderr: await response.text(),
          exitCode: 1,
          durationMs: 0,
          error: `Modal API error: ${response.status}`,
        };
      }

      return (await response.json()) as ExecuteCodeResult;
    } catch (err) {
      return {
        ok: false,
        stdout: "",
        stderr: err instanceof Error ? err.message : String(err),
        exitCode: 1,
        durationMs: 0,
        error: "Modal execution failed",
      };
    }
  }

  // Custom execution service integration
  if (config.provider === "custom") {
    if (!config.baseUrl) {
      return {
        ok: false,
        stdout: "",
        stderr: "",
        exitCode: 1,
        durationMs: 0,
        error: "Custom execution service requires EXECUTION_SERVICE_URL.",
      };
    }

    try {
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };

      if (config.apiKey) {
        headers["Authorization"] = `Bearer ${config.apiKey}`;
      }

      const response = await fetch(`${config.baseUrl}/execute`, {
        method: "POST",
        headers,
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(request.timeoutMs + REMOTE_MARGIN_MS),
      });

      if (!response.ok) {
        return {
          ok: false,
          stdout: "",
          stderr: await response.text(),
          exitCode: 1,
          durationMs: 0,
          error: `Execution service error: ${response.status}`,
        };
      }

      return (await response.json()) as ExecuteCodeResult;
    } catch (err) {
      return {
        ok: false,
        stdout: "",
        stderr: err instanceof Error ? err.message : String(err),
        exitCode: 1,
        durationMs: 0,
        error: "Custom execution service request failed",
      };
    }
  }

  return {
    ok: false,
    stdout: "",
    stderr: "",
    exitCode: 1,
    durationMs: 0,
    error: "Unknown execution provider",
  };
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Languages supported by the execution service.
 * E2B's default Jupyter kernel and the local Docker adapter both support Python.
 * Expand this when additional templates/backends are wired in.
 */
export const SUPPORTED_LANGUAGES = ["python"] as string[];

/**
 * Execute code in the configured execution environment.
 *
 * Routing logic:
 * 1. If EXECUTION_SERVICE_PROVIDER is set → use remote service
 * 2. Else if NIRLO_SANDBOX_CONTAINER_ENABLED is true → use local Docker
 * 3. Else → return disabled error
 *
 * This allows:
 * - Local dev: npm run dev (uses Docker)
 * - Vercel staging: EXECUTION_SERVICE_PROVIDER=e2b (uses E2B)
 */
export async function executeCode(input: ExecuteCodeRequest): Promise<ExecuteCodeResult> {
  const request = { ...input, timeoutMs: clampTimeout(input.timeoutMs) };
  const remoteConfig = getRemoteExecutionConfig();

  if (remoteConfig) {
    if (!isRemoteExecutionReady(remoteConfig)) {
      return {
        ok: false,
        stdout: "",
        stderr: "",
        exitCode: 1,
        durationMs: 0,
        error: `Execution provider '${remoteConfig.provider}' is configured but not ready.`,
      };
    }
    return executeRemote(request, remoteConfig);
  }

  if (isSandboxEnabled()) {
    return executeLocal(request);
  }

  return {
    ok: false,
    stdout: "",
    stderr: "",
    exitCode: 1,
    durationMs: 0,
    error:
      "Code execution is disabled. Set NIRLO_SANDBOX_CONTAINER_ENABLED=true (local) or EXECUTION_SERVICE_PROVIDER (remote).",
  };
}

/**
 * Check if code execution is available in the current environment.
 */
export function isExecutionAvailable(): boolean {
  const remoteConfig = getRemoteExecutionConfig();
  if (remoteConfig && isRemoteExecutionReady(remoteConfig)) return true;
  return isSandboxEnabled();
}

/**
 * Get the current execution backend (for debugging/telemetry).
 */
export function getExecutionBackend(): "local" | "e2b" | "modal" | "custom" | "disabled" {
  const remoteConfig = getRemoteExecutionConfig();
  if (remoteConfig && isRemoteExecutionReady(remoteConfig)) {
    return remoteConfig.provider;
  }
  if (isSandboxEnabled()) {
    return "local";
  }
  return "disabled";
}

// ─── Preview Sandbox (E2B only) ──────────────────────────────────────────────

/**
 * E2B sandbox templates that map to builder artifact types. Both are public templates that E2B
 * maintains: nothing has to be built or published in the account.
 */
export const E2B_PREVIEW_TEMPLATES = {
  /** Next.js dev server: Node 20 and 2 GB of memory ("base" has 512 MB, too little for it) */
  "nextjs-bundle": "code-interpreter-v1",
  /** Node.js / generic server */
  node: "base",
} as const;

const MAX_SERVER_OUTPUT = 50_000;

export type PreviewSandboxRequest = {
  /** E2B template name (e.g. "code-interpreter-v1", "base") */
  template: string;
  /** Files to write into the sandbox — { "path/in/sandbox": "content" } */
  files: Record<string, string>;
  /** Binary files to write beside them, by path */
  images?: Record<string, Buffer>;
  /** Adapts the files to the public host of the sandbox, known only once it exists */
  prepareFiles?: (files: Record<string, string>, host: string) => Promise<Record<string, string>>;
  /** Shell command to run after writing files (e.g. "npm install && npm run dev") */
  startCommand: string;
  /** Port the preview server listens on (default 3000) */
  port?: number;
  /** How long to wait (ms) for the preview URL to become reachable (default 30_000) */
  readyTimeoutMs?: number;
  /** The project shown, from previewProjectKey: stopOlderPreviews finds its older previews by it. */
  projectKey?: string;
  /** Called once E2B gave a machine, before any work. False stops the machine. */
  onMachine?: () => Promise<boolean>;
};

export type PreviewSandboxResult = {
  ok: boolean;
  sbxId?: string;
  previewUrl?: string;
  /** One of our texts, shown to the user */
  error?: string;
  /** What E2B or the server said, for the log only */
  detail?: string;
  /** The error of the project itself, when its server showed one: the builder can correct it. */
  codeError?: string;
  /** E2B gave no machine: too many run at once, or too many were asked. */
  isBusy?: boolean;
};

export const PREVIEW_BUSY_TEXT =
  "Live preview is busy right now. Your project is unchanged. Please try again in a few minutes." as const;

/** E2B refused for another reason: key, plan, credit, or a fault on its side. */
export const PREVIEW_UNAVAILABLE_TEXT =
  "Live preview is not available right now. Your project is unchanged. Please try again later." as const;

const PREVIEW_FAILED_TEXT = "Preview sandbox failed.";

const detailOf = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : "unknown").slice(0, 300);

/** The label of a preview machine. E2B sees this hash only, not the ids. */
const PROJECT_LABEL = "nirloProject";

/**
 * One key for a user and a chat. The user id comes from the session, so a chat id made up by the
 * browser can only point to the previews of the same user.
 */
export function previewProjectKey(userId: string, chatId: unknown): string | undefined {
  if (!userId || typeof chatId !== "string" || !chatId) return undefined;
  return createHash("sha256").update(JSON.stringify([userId, chatId])).digest("hex");
}

/** Errors of the e2b package: 429 and 503. */
const isBusyError = (error: unknown) =>
  error instanceof Error && (error.name === "RateLimitError" || error.name === "ServiceBusyError");

/**
 * Stops the previews of the same project that started before this one. It runs after the answer,
 * when a newer one may have started: that one stays. Never throws: a preview left open ends by itself.
 */
export async function stopOlderPreviews(projectKey: string, sbxId: string): Promise<void> {
  const apiKey = getRemoteExecutionConfig()?.apiKey;
  if (!apiKey) return;
  const options = { apiKey, requestTimeoutMs: 5_000, retries: 0 };
  try {
    const { Sandbox } = await import("@e2b/code-interpreter");
    const running = await Sandbox.list({
      ...options,
      query: { metadata: { [PROJECT_LABEL]: projectKey }, state: ["running"] },
    }).nextItems();
    // The label is checked again here, so that a filter that E2B ignored stops no one else's preview.
    const mine = running.filter((one) => one.metadata?.[PROJECT_LABEL] === projectKey);
    const current = mine.find((one) => one.sandboxId === sbxId);
    // Without it in the list, its start time is unknown and nothing is stopped.
    const older = current ? mine.filter((one) => one.startedAt < current.startedAt) : [];
    await Promise.allSettled(older.map((one) => Sandbox.kill(one.sandboxId, options)));
  } catch (error) {
    console.warn("[sandbox/preview] older previews not stopped:", error instanceof Error ? error.name : "unknown");
  }
}

/**
 * Stops one preview, which the browser names when its user closes it. The machine must carry the
 * label of this user and chat, so no one stops the preview of someone else. Never throws.
 */
export async function stopPreview(projectKey: string, sbxId: string): Promise<void> {
  const apiKey = getRemoteExecutionConfig()?.apiKey;
  if (!apiKey) return;
  const options = { apiKey, requestTimeoutMs: 5_000, retries: 0 };
  try {
    const { Sandbox } = await import("@e2b/code-interpreter");
    const { metadata } = await Sandbox.getInfo(sbxId, options);
    if (metadata?.[PROJECT_LABEL] === projectKey) await Sandbox.kill(sbxId, options);
  } catch (error) {
    // Also when it has already ended.
    console.warn("[sandbox/preview] preview not stopped:", error instanceof Error ? error.name : "unknown");
  }
}

/**
 * Spin up a long-lived E2B sandbox, write files, start the dev server,
 * and return a public preview URL.
 *
 * Only supported when EXECUTION_SERVICE_PROVIDER=e2b and E2B_API_KEY is set.
 * Returns { ok: false } on any other backend.
 */
export async function createPreviewSandbox(request: PreviewSandboxRequest): Promise<PreviewSandboxResult> {
  const remoteConfig = getRemoteExecutionConfig();

  if (!remoteConfig || remoteConfig.provider !== "e2b" || !remoteConfig.apiKey) {
    return { ok: false, error: "Preview sandboxes require EXECUTION_SERVICE_PROVIDER=e2b and E2B_API_KEY." };
  }

  try {
    const { Sandbox } = await import("@e2b/code-interpreter");
    const port = request.port ?? 3000;
    const readyTimeoutMs = request.readyTimeoutMs ?? 30_000;

    // Create sandbox from template (timeout long enough for npm install + build)
    const sandbox = await Sandbox.create(request.template, {
      apiKey: remoteConfig.apiKey,
      timeoutMs: PREVIEW_LIFETIME_SECONDS * 1000,
      // The library asks three times more by default, and all users share the pace of one E2B account.
      retries: 1,
      ...(request.projectKey ? { metadata: { [PROJECT_LABEL]: request.projectKey } } : {}),
    });
    if (request.onMachine && !(await request.onMachine().catch(() => false))) {
      await sandbox.kill().catch(() => undefined);
      return { ok: false, error: "Preview refused." };
    }

    const sbxId = sandbox.sandboxId;
    const host = sandbox.getHost(port);

    // Write all artifact files — kill the sandbox if writing fails to avoid orphans
    try {
      const files = (await request.prepareFiles?.(request.files, host)) ?? request.files;
      for (const [filePath, content] of Object.entries(files)) {
        await sandbox.files.write(filePath, content);
      }
      for (const [filePath, bytes] of Object.entries(request.images ?? {})) {
        await sandbox.files.write(filePath, new Blob([new Uint8Array(bytes)]));
      }
    } catch (writeErr) {
      await sandbox.kill().catch(() => undefined);
      return {
        ok: false,
        error: PREVIEW_FAILED_TEXT,
        detail: `files not written: ${detailOf(writeErr)}`,
      };
    }

    // Kept to say what stopped the project.
    let output = "";
    const keepOutput = (data: string) => {
      output = (output + data).slice(-MAX_SERVER_OUTPUT);
    };

    // Start dev server in background — kill sandbox if start command fails
    try {
      // By default E2B stops a command after 60 s, background or not. 0 lets the server run as
      // long as the sandbox, which ends by itself (timeoutMs above).
      await sandbox.commands.run(request.startCommand, {
        background: true,
        timeoutMs: 0,
        onStdout: keepOutput,
        onStderr: keepOutput,
      });
    } catch (startErr) {
      await sandbox.kill().catch(() => undefined);
      return {
        ok: false,
        error: PREVIEW_UNAVAILABLE_TEXT,
        detail: `command not started: ${detailOf(startErr)}`,
      };
    }

    // Obtain the public URL for the preview port
    const previewUrl = `https://${host}`;

    // Poll until the server responds or we time out
    const deadline = Date.now() + readyTimeoutMs;
    let reachable = false;
    while (Date.now() < deadline) {
      try {
        const probe = await fetch(previewUrl, { signal: AbortSignal.timeout(3_000) });
        if (probe.ok || probe.status < 500) {
          reachable = true;
          break;
        }
      } catch {
        // server not up yet — wait and retry
      }
      await new Promise((r) => setTimeout(r, 1_500));
    }

    if (!reachable) {
      await sandbox.kill().catch(() => undefined);
      return {
        ok: false,
        error: PREVIEW_FAILED_TEXT,
        detail: `not reachable within ${readyTimeoutMs}ms`,
        codeError: readServerError(output) ?? undefined,
      };
    }

    return { ok: true, sbxId, previewUrl };
  } catch (err) {
    if (isBusyError(err)) return { ok: false, error: PREVIEW_BUSY_TEXT, isBusy: true, detail: detailOf(err) };
    return { ok: false, error: PREVIEW_UNAVAILABLE_TEXT, detail: detailOf(err) };
  }
}

/**
 * Whether preview sandboxes (createPreviewSandbox) are available.
 */
export function isPreviewSandboxAvailable(): boolean {
  const remoteConfig = getRemoteExecutionConfig();
  return Boolean(remoteConfig && remoteConfig.provider === "e2b" && isRemoteExecutionReady(remoteConfig));
}
