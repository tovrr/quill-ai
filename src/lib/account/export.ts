import "server-only";
import { getChatsByUserId, getMessagesByChatId } from "@/lib/data/db-helpers";

type ExportedUser = { id: string; name?: string | null; email: string; createdAt?: Date | string | null };

/** The JSON file of "Download your data", one conversation at a time. */
export async function* exportConversations(user: ExportedUser): AsyncGenerator<string, void, void> {
  const chats = await getChatsByUserId(user.id);
  const account = { name: user.name ?? null, email: user.email, createdAt: user.createdAt ?? null };
  yield `{"exportedAt":${JSON.stringify(new Date())},"account":${JSON.stringify(account)},"conversations":[`;

  for (const [index, chat] of chats.entries()) {
    const messages = await getMessagesByChatId(chat.id);
    const conversation = {
      title: chat.title,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      messages: messages.map(({ role, content, createdAt }) => ({ role, content, createdAt })),
    };
    yield `${index > 0 ? "," : ""}${JSON.stringify(conversation)}`;
  }
  yield "]}\n";
}
