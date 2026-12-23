import { NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { getChatShare, shareChat, unshareChat, type ChatShare } from "@/lib/data/chat-shares";
import { getChatById } from "@/lib/data/db-helpers";

interface Params {
  params: Promise<{ chatId: string }>;
}

const NO_STORE = { "Cache-Control": "no-store" };

// Never shown: the share window has its own text, or asks again.
const REFUSALS = {
  invalid: { error: "Invalid request", status: 400 },
  changed: { error: "The conversation has changed", status: 409 },
};

/** Runs `action` for the owner of the chat only, and answers with the state of its link. */
async function forOwner({ params }: Params, action: (chatId: string) => Promise<ChatShare | null | keyof typeof REFUSALS>) {
  const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  if (!sessionData?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const { chatId } = await params;
  try {
    const chat = await getChatById(chatId);
    if (!chat || chat.userId !== sessionData.user.id) {
      return NextResponse.json({ error: "Chat not found" }, { status: 404, headers: NO_STORE });
    }

    const share = await action(chatId);
    if (typeof share === "string") {
      const { error, status } = REFUSALS[share];
      return NextResponse.json({ error }, { status, headers: NO_STORE });
    }
    return NextResponse.json(
      { share: share && { path: `/share/${share.token}`, hasNewMessages: share.hasNewMessages } },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("[chat-share] request failed", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Sharing is not available right now." }, { status: 500, headers: NO_STORE });
  }
}

export async function GET(_: Request, context: Params) {
  return forOwner(context, getChatShare);
}

/** `messageIds`: the messages the owner has on screen. 409 when the saved ones are no longer the same. */
export async function POST(request: Request, context: Params) {
  const body = (await request.json().catch(() => null)) as { messageIds?: unknown } | null;
  const messageIds = body?.messageIds;
  return forOwner(context, async (chatId) => {
    if (!Array.isArray(messageIds) || !messageIds.every((id) => typeof id === "string")) return "invalid";
    return (await shareChat(chatId, messageIds)) ?? "changed";
  });
}

export async function DELETE(_: Request, context: Params) {
  return forOwner(context, async (chatId) => {
    await unshareChat(chatId);
    return null;
  });
}
