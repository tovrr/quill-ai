import { copyText } from "@/lib/clipboard";

export type Share = { path: string; hasNewMessages: boolean };

export type ShareState = {
  /** undefined: not known yet. null: the chat is private. */
  share: Share | null | undefined;
  busy: boolean;
  copied: boolean;
  error: string | null;
};

export const INITIAL_SHARE_STATE: ShareState = { share: undefined, busy: false, copied: false, error: null };

const REQUEST_ERROR_TEXT = "Something went wrong. Please try again.";
const COPY_ERROR_TEXT = "Copy failed. Select the link and copy it.";
const COPIED_MS = 1500;

export function shareUrl(share: Share): string {
  return `${window.location.origin}${share.path}`;
}

/** The actions of the share window. `onChange` gets each new state until `close` is called. */
export function createShareController(chatId: string, onChange: (state: ShareState) => void) {
  let state = INITIAL_SHARE_STATE;
  let open = true;

  const update = (change: Partial<ShareState>) => {
    state = { ...state, ...change };
    if (open) onChange(state);
  };

  const send = async (method: "GET" | "POST" | "DELETE") => {
    try {
      update({ share: await requestShare(chatId, method) });
    } catch {
      update({ error: REQUEST_ERROR_TEXT });
    }
  };

  const change = async (method: "POST" | "DELETE") => {
    update({ busy: true, error: null, copied: false });
    await send(method);
    update({ busy: false });
  };

  return {
    load: () => {
      open = true;
      return send("GET");
    },
    /** Creates the link, or adds the new messages to it. */
    share: () => change("POST"),
    stop: () => change("DELETE"),
    copy: async () => {
      if (!state.share) return;
      if (await copyText(shareUrl(state.share))) {
        update({ copied: true, error: null });
        setTimeout(() => update({ copied: false }), COPIED_MS);
      } else {
        update({ error: COPY_ERROR_TEXT });
      }
    },
    close: () => {
      open = false;
    },
  };
}

export type ShareController = ReturnType<typeof createShareController>;

async function requestShare(chatId: string, method: "GET" | "POST" | "DELETE"): Promise<Share | null> {
  const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/share`, { method, cache: "no-store" });
  if (!response.ok) throw new Error(`Share request failed (${response.status})`);
  return ((await response.json()) as { share: Share | null }).share;
}
