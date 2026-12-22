import { NextResponse } from "next/server";
import { headers as nextHeaders } from "next/headers";
import { auth } from "@/lib/auth/server";
import { getChatShare, shareChat, unshareChat, type ChatShare } from "@/lib/data/chat-shares";
import { getChatById } from "@/lib/data/db-helpers";

interface Params {
  params: Promise<{ chatId: string }>;
}

const NO_STORE = { "Cache-Control": "no-store" };

/** Runs `action` for the owner of the chat only, and answers with the state of its link. */
async function forOwner({ params }: Params, action: (chatId: string) => Promise<ChatShare | null>) {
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

export async function POST(_: Request, context: Params) {
  return forOwner(context, shareChat);
}

export async function DELETE(_: Request, context: Params) {
  return forOwner(context, async (chatId) => {
    await unshareChat(chatId);
    return null;
  });
}
