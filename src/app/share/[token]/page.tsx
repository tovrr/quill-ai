import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowRightIcon, PlusIcon } from "@heroicons/react/24/outline";
import { SharedMessageBody } from "@/components/agent/SharedMessageBody";
import { NirloWordmark, QuillLogo } from "@/components/ui/QuillLogo";
import { getSharedChat, type SharedChat } from "@/lib/data/chat-shares";
import { UNTITLED_SHARED_CHAT, type SharedMessage } from "@/lib/chat/shared-message";
import { getTranslator } from "@/lib/i18n/server";
import { dateLocale } from "@/lib/i18n/translate";

// Read on every visit: a link that was turned off must stop working at once.
export const dynamic = "force-dynamic";

// The address is the key to the chat: keep it out of search engines and of the sites it links to.
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getTranslator();
  return {
    title: t("Shared conversation — Nirlo"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

interface Props {
  params: Promise<{ token: string }>;
}

function MessageBubble({ message }: { message: SharedMessage }) {
  const isUser = message.role === "user";

  return (
    <div className={`flex items-start gap-3 ${isUser ? "flex-row-reverse" : ""}`}>
      {/* Avatar */}
      {isUser ? (
        <div className="w-7 h-7 rounded-full bg-quill-accent-2 flex items-center justify-center text-[11px] font-bold text-white shrink-0 mt-0.5">
          U
        </div>
      ) : (
        <div className="w-7 h-7 rounded-full bg-quill-surface border border-quill-border flex items-center justify-center shrink-0 mt-0.5">
          <QuillLogo size={15} />
        </div>
      )}

      {/* Bubble */}
      <div
        className={`min-w-0 max-w-[80%] px-4 py-3 rounded-2xl text-sm leading-relaxed ${
          isUser
            ? "rounded-tr-sm bg-quill-surface-2 border border-quill-border-2 text-quill-text"
            : "rounded-tl-sm bg-quill-surface border border-quill-border text-quill-text"
        }`}
      >
        <SharedMessageBody message={message} />
      </div>
    </div>
  );
}

export default async function SharePage({ params }: Props) {
  const { token } = await params;

  let chat: SharedChat | null = null;
  try {
    chat = await getSharedChat(token);
  } catch (error) {
    console.error("[chat-share] page failed", error instanceof Error ? error.name : "unknown error");
  }

  if (!chat) notFound();

  const { locale, t } = await getTranslator();
  const count = chat.messages.length;

  return (
    <div className="min-h-screen bg-quill-bg flex flex-col">
      {/* Top banner */}
      <div className="border-b border-quill-border bg-quill-surface-2 shrink-0">
        <div className="max-w-3xl mx-auto px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <NirloWordmark height={22} />
            <span className="text-quill-border-2">·</span>
            <span className="text-xs text-quill-muted">{t("Shared conversation")}</span>
          </div>
          <Link
            href="/agent"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-quill-accent hover:bg-quill-accent-2 text-white text-xs font-medium transition-all"
          >
            <PlusIcon className="h-3 w-3" />
            {t("Try Nirlo")}
          </Link>
        </div>
      </div>

      {/* Chat title */}
      <div className="max-w-3xl mx-auto w-full px-6 pt-8 pb-4">
        <h1 className="text-lg font-semibold text-quill-text">{chat.title === UNTITLED_SHARED_CHAT ? t(UNTITLED_SHARED_CHAT) : chat.title}</h1>
        <p className="text-xs text-quill-muted mt-1">
          {t(count === 1 ? "{n} message" : "{n} messages", { n: count })}
          {chat.createdAt && (
            <>
              {" "}· {new Date(chat.createdAt).toLocaleDateString(dateLocale(locale) ?? "en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </>
          )}
        </p>
      </div>

      {/* Messages */}
      <div className="flex-1 max-w-3xl mx-auto w-full px-6 pb-12 space-y-5">
        {chat.messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
            <div className="w-12 h-12 rounded-2xl bg-quill-surface border border-quill-border flex items-center justify-center">
              <QuillLogo size={24} />
            </div>
            <p className="text-sm text-quill-muted">{t("No messages in this conversation.")}</p>
          </div>
        ) : (
          chat.messages.map((message, index) => (
            <MessageBubble key={index} message={message} />
          ))
        )}
      </div>

      {/* Footer CTA */}
      <div className="border-t border-quill-border bg-quill-surface-2 shrink-0">
        <div className="max-w-3xl mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-quill-text">{t("Start your own conversation in Nirlo")}</p>
            <p className="text-xs text-quill-muted mt-0.5">{t("Secure control center for AI agents.")}</p>
          </div>
          <Link
            href="/agent"
            className="shrink-0 flex items-center gap-2 px-5 py-2.5 rounded-xl bg-quill-accent hover:bg-quill-accent-2 text-white text-sm font-medium transition-all shadow-lg shadow-[var(--color-quill-glow-44)]"
          >
            {t("Start chatting")}
            <ArrowRightIcon className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}
