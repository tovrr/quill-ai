"use client";

import { useRouter } from "next/navigation";
import { BookOpenIcon } from "@heroicons/react/24/outline";
import { ShareChatButton } from "@/components/agent/ShareChat";
import { AccountMenu } from "@/components/layout/AccountMenu";
import { Button } from "@/components/ui/button";
import type { ReloadConversation } from "@/lib/chat/share-controller";
import { useT } from "@/components/LocaleProvider";

/**
 * The right side of the chat header. From `md` the sidebar has the docs and the account, so they
 * are not repeated here. In focus mode there is no sidebar: they stay, or nothing would lead to
 * the settings and back out of that mode.
 */
export function ChatHeaderActions({
  sidebarShown,
  account,
  sharedChatId,
  shareButtonShown,
  reloadConversation,
}: {
  sidebarShown: boolean;
  account: "loading" | "signed-in" | "guest";
  /** The open conversation, for a signed-in user. */
  sharedChatId: string | null;
  /** False until its messages are on screen: the sidebar can still open the share window. */
  shareButtonShown: boolean;
  reloadConversation: ReloadConversation;
}) {
  const t = useT();
  const router = useRouter();
  const inSidebar = sidebarShown ? "md:hidden" : "";

  return (
    <div className="ml-auto flex shrink-0 items-center gap-1.5 md:gap-2">
      <Button
        onClick={() => router.push("/docs")}
        variant="outline"
        size="sm"
        className={`h-8 gap-1.5 rounded-lg border-quill-border bg-quill-surface px-2.5 text-[11px] ${inSidebar}`}
        title={t("Open docs")}
      >
        <BookOpenIcon className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">{t("Docs")}</span>
      </Button>

      {sharedChatId && (
        <ShareChatButton chatId={sharedChatId} shown={shareButtonShown} reloadConversation={reloadConversation} />
      )}

      {account === "signed-in" && (
        <div data-slot="header-account" className={inSidebar}>
          <AccountMenu compact />
        </div>
      )}
      {account === "guest" && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 rounded-lg border-quill-border bg-quill-surface px-2.5 text-[11px] md:h-9 md:px-3 md:text-xs"
          onClick={() => router.push("/login?callbackUrl=/agent")}
        >
          {t("Sign in")}
        </Button>
      )}
    </div>
  );
}
