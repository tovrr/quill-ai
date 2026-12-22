"use client";

import { useEffect, useState } from "react";
import { ShareIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { copyText } from "@/lib/clipboard";

type Share = { path: string; hasNewMessages: boolean };

const ERROR_TEXT = "Something went wrong. Please try again.";

/** The link of a chat: create it, copy it, add the new messages to it, turn it off. */
export function ShareChatDialog({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  // undefined: not known yet. null: the chat is private.
  const [share, setShare] = useState<Share | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    requestShare(chatId, "GET")
      .then((next) => current && setShare(next))
      .catch(() => current && setError(ERROR_TEXT));
    return () => {
      current = false;
    };
  }, [chatId]);

  const run = async (method: "POST" | "DELETE") => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      setShare(await requestShare(chatId, method));
    } catch {
      setError(ERROR_TEXT);
    } finally {
      setBusy(false);
    }
  };

  const url = share ? `${window.location.origin}${share.path}` : "";

  const handleCopy = async () => {
    if (await copyText(url)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } else {
      setError("Copy failed. Select the link and copy it.");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <ShareChatPanel
        share={share}
        url={url}
        busy={busy}
        copied={copied}
        error={error}
        onShare={() => void run("POST")}
        onStop={() => void run("DELETE")}
        onCopy={() => void handleCopy()}
      />
    </Dialog>
  );
}

/** What the window shows for each state of the link. */
export function ShareChatPanel({
  share,
  url,
  busy,
  copied,
  error,
  onShare,
  onStop,
  onCopy,
}: {
  share: Share | null | undefined;
  url: string;
  busy: boolean;
  copied: boolean;
  error: string | null;
  onShare: () => void;
  onStop: () => void;
  onCopy: () => void;
}) {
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
          value={url}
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
          <Button type="button" variant="outline" disabled={busy} onClick={onStop} className="h-10">
            Stop sharing
          </Button>
        )}
        {share?.hasNewMessages && (
          <Button type="button" variant="outline" disabled={busy} onClick={onShare} className="h-10">
            Add new messages
          </Button>
        )}
        {share ? (
          <Button type="button" disabled={busy} onClick={onCopy} className="h-10">
            {copied ? "Copied!" : "Copy link"}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={busy || share === undefined}
            onClick={onShare}
            className="h-10"
          >
            Create link
          </Button>
        )}
      </div>
    </DialogContent>
  );
}

export async function requestShare(chatId: string, method: "GET" | "POST" | "DELETE"): Promise<Share | null> {
  const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/share`, { method, cache: "no-store" });
  if (!response.ok) throw new Error(`Share request failed (${response.status})`);
  return ((await response.json()) as { share: Share | null }).share;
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
