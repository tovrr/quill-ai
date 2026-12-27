import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { headers as nextHeaders } from "next/headers";
import { db } from "@/db";
import { chats, messageFiles } from "@/db/schema";
import { auth } from "@/lib/auth/server";

interface Params {
  params: Promise<{ fileId: string }>;
}

function sanitizeFilename(input: string | null): string {
  if (!input) return "attachment";
  return input.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "attachment";
}

/**
 * The browser may keep its copy but must ask before every display, so an image is no longer shown
 * once its conversation is deleted or its owner signed out. A file never changes: its id is enough
 * as a version, and a copy still allowed is confirmed without reading the file again.
 */
const CACHE_CONTROL = "private, no-cache";

function hasCurrentCopy(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(",").some((value) => value.trim().replace(/^W\//, "") === etag);
}

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: Request, { params }: Params) {
  const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  if (!sessionData?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const { fileId } = await params;

  // A page of the builder only gets images of its own conversation.
  const requiredChatId = new URL(req.url).searchParams.get("chat");

  // Without the bytes: they are read only for the owner, and only when they must be sent.
  const [owned] = await db
    .select({ id: messageFiles.id })
    .from(messageFiles)
    .innerJoin(chats, eq(messageFiles.chatId, chats.id))
    .where(
      and(
        eq(messageFiles.id, fileId),
        eq(chats.userId, sessionData.user.id),
        requiredChatId === null ? undefined : eq(messageFiles.chatId, requiredChatId),
      ),
    )
    .limit(1);

  if (!owned) return notFound();

  const etag = `"${owned.id}"`;
  if (hasCurrentCopy(req.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": CACHE_CONTROL } });
  }

  const file = await db.query.messageFiles.findFirst({
    where: eq(messageFiles.id, owned.id),
  });

  // Deleted between the two reads.
  if (!file) return notFound();

  const bytes = Buffer.from(file.dataBase64, "base64");
  const filename = sanitizeFilename(file.filename);
  // Shown in the app only as an image; any other file is saved to disk.
  const disposition = file.mediaType.startsWith("image/") ? "inline" : "attachment";

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": file.mediaType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${disposition}; filename="${filename}"`,
      // Opened alone in a tab, a file runs nothing.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "Cache-Control": CACHE_CONTROL,
      ETag: etag,
    },
  });
}
