import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { headers as nextHeaders } from "next/headers";
import { db } from "@/db";
import { chats, messageFiles } from "@/db/schema";
import { auth } from "@/lib/auth/server";

interface Params {
  params: Promise<{ fileId: string }>;
}

/** The name in plain letters, then the real one, with its accents, for the browsers that read it: all of today. */
function dispositionOf(mediaType: string, name: string | null): string {
  const real = [...(name || "attachment")].slice(0, 120).join("");
  const plain = real.replace(/[^a-zA-Z0-9._-]/g, "_");
  // Half of a pair of UTF-16 units cannot be encoded.
  const encoded = encodeURIComponent(real.replace(/\p{Surrogate}/gu, "_")).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  // Shown in the app only as an image; any other file is saved to disk.
  return `${mediaType.startsWith("image/") ? "inline" : "attachment"}; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

/**
 * The browser may keep its copy but must ask before every display, so an image is no longer shown
 * once its conversation is deleted or its owner signed out. A file never changes: its id and the
 * version of the headers below are enough, and a copy still allowed is confirmed without reading the
 * file again.
 */
const CACHE_CONTROL = "private, no-cache";

/** To raise when the headers of a file change: the browsers then fetch it again, headers included. */
const HEADERS_VERSION = 2;

/** Opened alone in a tab, a file runs nothing. */
const CONTENT_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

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
    .select({ id: messageFiles.id, mediaType: messageFiles.mediaType, filename: messageFiles.filename })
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

  const etag = `"${owned.id}-${HEADERS_VERSION}"`;
  const headers = {
    "Content-Disposition": dispositionOf(owned.mediaType, owned.filename),
    "Content-Security-Policy": CONTENT_POLICY,
    "Cache-Control": CACHE_CONTROL,
    ETag: etag,
  };
  if (hasCurrentCopy(req.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }

  const file = await db.query.messageFiles.findFirst({
    where: eq(messageFiles.id, owned.id),
  });

  // Deleted between the two reads.
  if (!file) return notFound();

  const bytes = Buffer.from(file.dataBase64, "base64");

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": file.mediaType,
      "Content-Length": String(bytes.length),
      ...headers,
    },
  });
}
