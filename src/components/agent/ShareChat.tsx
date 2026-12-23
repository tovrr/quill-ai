"use client";

import { useEffect, useState } from "react";
import { ShareIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isShareRequested, onShareWindow } from "@/lib/chat/share-window";
import {
  INITIAL_SHARE_STATE,
  createShareController,
  shareUrl,
  type ReloadConversation,
  type ShareController,
  type ShareState,
} from "@/lib/chat/share-controller";
import { useSystemText, useT } from "@/components/LocaleProvider";

/** The link of a chat: create it, copy it, add the new messages to it, turn it off. */
export function ShareChatDialog({
  chatId,
  reloadConversation,
  onClose,
}: {
  chatId: string;
  reloadConversation: ReloadConversation;
  onClose: () => void;
}) {
  const [state, setState] = useState(INITIAL_SHARE_STATE);
  const [controller] = useState(() => createShareController(chatId, reloadConversation, setState));

  // The page gives a new function at each render, and the window keeps one controller.
  useEffect(() => controller.setReload(reloadConversation), [controller, reloadConversation]);

  useEffect(() => {
    void controller.load();
    return controller.close;
  }, [controller]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <ShareChatPanel state={state} controller={controller} />
    </Dialog>
  );
}

/** What the window shows for each state of the link. */
export function ShareChatPanel({ state, controller }: { state: ShareState; controller: ShareController }) {
  const t = useT();
  const systemText = useSystemText();
  const { share, busy, copied, error } = state;

  return (
    <DialogContent className="w-[calc(100%-2rem)] max-w-md">
      <DialogHeader className="pr-6">
        <DialogTitle>{t("Share chat")}</DialogTitle>
        <DialogDescription>
          {share
            ? t("Anyone with this link can read the messages sent before you shared. New messages stay private.")
            : t("Create a link that lets anyone read this chat, without an account. They cannot reply.")}
        </DialogDescription>
      </DialogHeader>

      <p className="mt-3 text-sm text-quill-muted">
        {t("Files and images are not shared. Pages, documents and apps appear by title only.")}
      </p>

      {share && (
        <Input
          readOnly
          value={shareUrl(share)}
          aria-label={t("Share link")}
          onFocus={(event) => event.target.select()}
          className="mt-4 h-10 rounded-xl border-quill-border-2 bg-quill-bg text-sm"
        />
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-quill-accent-2">
          {systemText(error)}
        </p>
      )}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {share && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => void controller.stop()} className="h-10">
            {t("Stop sharing")}
          </Button>
        )}
        {share?.hasNewMessages && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => void controller.share()} className="h-10">
            {t("Add new messages")}
          </Button>
        )}
        {share ? (
          <Button type="button" disabled={busy} onClick={() => void controller.copy()} className="h-10">
            {copied ? t("Copied!") : t("Copy link")}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={busy || share === undefined}
            onClick={() => void controller.share()}
            className="h-10"
          >
            {t("Create link")}
          </Button>
        )}
      </div>
    </DialogContent>
  );
}

/** Holds the share window of the open chat. The same action in the sidebar opens it too. */
export function ShareChatButton({
  chatId,
  shown,
  reloadConversation,
}: {
  chatId: string;
  shown: boolean;
  reloadConversation: ReloadConversation;
}) {
  const t = useT();
  const [open, setOpen] = useState(() => typeof window !== "undefined" && isShareRequested(window.location.search));
  useEffect(() => onShareWindow(chatId, () => setOpen(true)), [chatId]);

  return (
    <>
      {shown && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setOpen(true)}
          aria-label={t("Share chat")}
          title={t("Share chat")}
          className="hidden size-9 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text md:inline-flex"
        >
          <ShareIcon className="h-4.5 w-4.5" aria-hidden="true" />
        </Button>
      )}
      {open && <ShareChatDialog chatId={chatId} reloadConversation={reloadConversation} onClose={() => setOpen(false)} />}
    </>
  );
}
