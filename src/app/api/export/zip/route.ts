import { errorForLog } from "@/lib/observability/error-reporting";
import { NextRequest, NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { setupScriptFile } from "@/lib/builder/canvas-files";
import { findPageImageIds } from "@/lib/builder/page-images";
import { extractPageImages } from "@/lib/builder/page-images-server";
import { withReadableNextConfig, withTypeErrorsAllowed } from "@/lib/builder/next-config";
import { completeNextProject } from "@/lib/builder/next-project";
import { PROJECT_MAX_BYTES, PROJECT_MAX_FILES } from "@/lib/builder/project-limits";
import { withProjectPaths } from "@/lib/builder/project-paths";
import { toViteProject } from "@/lib/builder/vite-project";
import { LIMIT_UNAVAILABLE_MESSAGE } from "@/lib/observability/limit-texts";
import { checkRateLimit } from "@/lib/observability/rate-limit";
import { readJsonBody } from "@/lib/observability/read-json-body";
import { createApiRequestContext, logApiCompletion, logApiStart } from "@/lib/observability/logging";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Far above what one person clicks, and wide enough for an office behind one address. */
const EXPORTS_PER_MINUTE = 30;
/** Contents and names together: a project imported at its limit can leave, whatever its names. */
const MAX_TOTAL_BYTES = PROJECT_MAX_BYTES + PROJECT_MAX_FILES * 1024;

interface ExportRequest {
  artifactType: "page" | "document" | "react-app" | "nextjs-bundle";
  artifactTitle: string;
  files: Record<string, string>;
  chatId?: unknown;
  /** For a React app: the file that starts it, and the CSS of its Tailwind classes. */
  entry?: unknown;
  styles?: { head?: unknown; body?: unknown };
  /** The project as a PowerShell script instead of a ZIP. */
  asScript?: unknown;
}

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * POST /api/export/zip
 *
 * Exports generated artifact files as a downloadable ZIP archive.
 * Accepts an object with artifactType, title, and file map.
 * Returns a binary ZIP stream with correct headers, or the setup script as text.
 */
export async function POST(req: NextRequest) {
  const requestContext = createApiRequestContext(req, "/api/export/zip");
  logApiStart(requestContext);

  const refuse = (status: number, error: string, message: string, retryAfterSeconds?: number) => {
    logApiCompletion(requestContext, { status, error });
    return NextResponse.json(
      { error: message },
      { status, headers: retryAfterSeconds ? { "retry-after": String(retryAfterSeconds) } : undefined },
    );
  };

  try {
    const limit = await checkRateLimit({ key: `export-zip:ip:${requestContext.ip}`, max: EXPORTS_PER_MINUTE, windowMs: 60_000 });
    if (limit.unavailable) return refuse(503, "rate_limit_unavailable", LIMIT_UNAVAILABLE_MESSAGE, limit.retryAfterSeconds);
    if (!limit.allowed) return refuse(429, "rate_limit", "Too many requests. Please retry shortly.", limit.retryAfterSeconds);

    const parsed = await readJsonBody<ExportRequest>(req);
    if (!parsed.ok) {
      logApiCompletion(requestContext, { status: parsed.status, error: parsed.error });
      return NextResponse.json({ error: parsed.message }, { status: parsed.status });
    }
    const body = parsed.body;

    if (!body.artifactType || !body.files || Object.keys(body.files).length === 0) {
      logApiCompletion(requestContext, {
        status: 400,
        error: "invalid_request_body",
      });
      return NextResponse.json(
        { error: "artifactType, artifactTitle, and files are required" },
        { status: 400 }
      );
    }

    if (Object.keys(body.files).length > PROJECT_MAX_FILES) {
      return refuse(400, "too_many_files", `Too many files (max ${PROJECT_MAX_FILES})`);
    }
    const bytes = Object.entries(body.files).reduce(
      (sum, [path, content]) => sum + Buffer.byteLength(path) + (typeof content === "string" ? Buffer.byteLength(content) : 0),
      0,
    );
    const styles = { head: textOf(body.styles?.head), body: textOf(body.styles?.body) };
    if (Buffer.byteLength(styles.head + styles.body) > PROJECT_MAX_BYTES) {
      return refuse(400, "too_large", "Total artifact size exceeds the 2 MB limit");
    }
    if (bytes > MAX_TOTAL_BYTES) return refuse(400, "too_large", "Total artifact size exceeds the 2 MB limit");

    const textFiles = Object.fromEntries(Object.entries(body.files).filter(([, content]) => typeof content === "string"));

    if (body.asScript === true) {
      const script = setupScriptFile(withTypeErrorsAllowed<string>(completeNextProject(await withReadableNextConfig<string>(textFiles))));
      logApiCompletion(requestContext, { status: 200 });
      // Streamed, as the ZIP below.
      return new NextResponse(new Blob([script.text]).stream(), {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "x-request-id": requestContext.requestId },
      });
    }

    // Dynamically import JSZip (ESM-only package)
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();

    const hasImages = findPageImageIds(Object.values(textFiles).join("\n")).length > 0;
    const session = hasImages ? await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null) : null;
    // The ZIP has to build where it goes, on a computer or at a host such as Vercel.
    const project =
      body.artifactType === "react-app"
        ? await toViteProject(textFiles, { title: textOf(body.artifactTitle), entry: textOf(body.entry), styles })
        : body.artifactType === "nextjs-bundle"
          ? completeNextProject(textFiles)
          : textFiles;
    const { files, images } = await extractPageImages(project, {
      userId: session?.user?.id,
      chatId: body.chatId,
      isApp: body.artifactType === "react-app" || body.artifactType === "nextjs-bundle",
    });

    // Add files to ZIP
    const exported = withTypeErrorsAllowed(await withReadableNextConfig(withProjectPaths<string | Buffer>({ ...files, ...images })));
    for (const [path, content] of Object.entries(exported)) {
      zip.file(path, content);
    }

    // Generate ZIP buffer
    const buffer = await zip.generateAsync({ type: "arraybuffer" });

    // Sanitize filename for header
    const sanitizedTitle = (body.artifactTitle || "export")
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9-]/g, "")
      .slice(0, 50);

    const timestamp = new Date().toISOString().split("T")[0];
    const filename = `${sanitizedTitle}-${timestamp}.zip`;

    logApiCompletion(requestContext, { status: 200 });

    // Streamed: with images, a ZIP can be over the 4.5 MB a Vercel function sends in one piece.
    return new NextResponse(new Blob([buffer]).stream(), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "x-request-id": requestContext.requestId,
      },
    });
  } catch (error) {
    console.error("[export/zip] Error:", errorForLog(error));
    logApiCompletion(requestContext, {
      status: 500,
      error: "export_failed",
    });
    return NextResponse.json(
      { error: "Failed to generate ZIP archive" },
      { status: 500 }
    );
  }
}
