import "server-only";
import { getChatsByUserId, getMessagesByChatId } from "@/lib/data/db-helpers";

type ExportedUser = { id: string; name?: string | null; email: string; createdAt?: Date | string | null };

// Read side by side, so that a long history fits in the time limit of the route.
const CHATS_PER_BATCH = 10;

/** The JSON file of "Download your data", a few conversations at a time. */
export async function* exportConversations(user: ExportedUser): AsyncGenerator<string, void, void> {
  const chats = await getChatsByUserId(user.id);
  const account = { name: user.name ?? null, email: user.email, createdAt: user.createdAt ?? null };
  yield `{"exportedAt":${JSON.stringify(new Date())},"account":${JSON.stringify(account)},"conversations":[`;

  for (let start = 0; start < chats.length; start += CHATS_PER_BATCH) {
    const batch = await Promise.all(
      chats.slice(start, start + CHATS_PER_BATCH).map(async (chat) => ({
        title: chat.title,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        messages: (await getMessagesByChatId(chat.id)).map(({ role, content, createdAt }) => ({
          role,
          content,
          createdAt,
        })),
      })),
    );
    yield `${start > 0 ? "," : ""}${batch.map((conversation) => JSON.stringify(conversation)).join(",")}`;
  }
  yield "]}\n";
}
