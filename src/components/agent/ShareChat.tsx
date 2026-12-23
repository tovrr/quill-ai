"use client";

import { useEffect, useState } from "react";
import { ShareIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  INITIAL_SHARE_STATE,
  createShareController,
  shareUrl,
  type ShareController,
  type ShareState,
} from "@/lib/chat/share-controller";

/** The link of a chat: create it, copy it, add the new messages to it, turn it off. */
export function ShareChatDialog({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const [state, setState] = useState(INITIAL_SHARE_STATE);
  const [controller] = useState(() => createShareController(chatId, setState));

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
  const { share, busy, copied, error } = state;

  return (
    <DialogContent className="w-[calc(100%-2rem)] max-w-md">
      <DialogHeader className="pr-6">
        <DialogTitle>Share chat</DialogTitle>
        <DialogDescription>
          {share
            ? "Anyone with this link can read the messages sent before you shared. New messages stay private."
            : "Create a link that lets anyone read this chat, without an account. They cannot reply."}
        </DialogDescription>
      </DialogHeader>

      <p className="mt-3 text-sm text-quill-muted">
        Files and images are not shared. Pages, documents and apps appear by title only.
      </p>

      {share && (
        <Input
          readOnly
          value={shareUrl(share)}
          aria-label="Share link"
          onFocus={(event) => event.target.select()}
          className="mt-4 h-10 rounded-xl border-quill-border-2 bg-quill-bg text-sm"
        />
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-quill-accent-2">
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {share && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => void controller.stop()} className="h-10">
            Stop sharing
          </Button>
        )}
        {share?.hasNewMessages && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => void controller.share()} className="h-10">
            Add new messages
          </Button>
        )}
        {share ? (
          <Button type="button" disabled={busy} onClick={() => void controller.copy()} className="h-10">
            {copied ? "Copied!" : "Copy link"}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={busy || share === undefined}
            onClick={() => void controller.share()}
            className="h-10"
          >
            Create link
          </Button>
        )}
      </div>
    </DialogContent>
  );
}

/** Opens the share window of the open chat, like the same action in the sidebar. */
export function ShareChatButton({ chatId }: { chatId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => setOpen(true)}
        aria-label="Share chat"
        title="Share chat"
        className="hidden size-9 rounded-lg text-quill-muted hover:bg-quill-surface-2 hover:text-quill-text md:inline-flex"
      >
        <ShareIcon className="h-4.5 w-4.5" aria-hidden="true" />
      </Button>
      {open && <ShareChatDialog chatId={chatId} onClose={() => setOpen(false)} />}
    </>
  );
}
