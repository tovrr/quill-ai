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
const MAX_SHARE_ATTEMPTS = 3;

export function shareUrl(share: Share): string {
  return `${window.location.origin}${share.path}`;
}

/** Shows the saved conversation on screen, and gives the ids of its messages. */
export type ReloadConversation = () => Promise<string[]>;

/** The actions of the share window. `onChange` gets each new state until `close` is called. */
export function createShareController(
  chatId: string,
  reload: ReloadConversation,
  onChange: (state: ShareState) => void,
) {
  let state = INITIAL_SHARE_STATE;
  let open = true;
  let reloadConversation = reload;

  const update = (change: Partial<ShareState>) => {
    state = { ...state, ...change };
    if (open) onChange(state);
  };

  const send = async (request: () => Promise<Share | null | undefined>) => {
    try {
      const share = await request();
      if (share !== undefined) update({ share });
    } catch {
      update({ error: REQUEST_ERROR_TEXT });
    }
  };

  const change = async (request: () => Promise<Share | null | undefined>) => {
    update({ busy: true, error: null, copied: false });
    await send(request);
    update({ busy: false });
  };

  // The server refuses when the saved messages are no longer the ones on screen: they are shown,
  // then it is asked again. Undefined: the window was closed meanwhile.
  const shareWhatIsShown = async () => {
    for (let attempt = 0; attempt < MAX_SHARE_ATTEMPTS; attempt += 1) {
      const messageIds = await reloadConversation();
      if (!open) return undefined;
      const response = await fetchShare(chatId, "POST", { messageIds });
      if (response.status !== 409) return readShare(response);
    }
    throw new Error("The conversation kept changing");
  };

  return {
    load: () => {
      open = true;
      return send(() => requestShare(chatId, "GET"));
    },
    setReload: (next: ReloadConversation) => {
      reloadConversation = next;
    },
    /** Creates the link, or adds the new messages to it, once the saved messages are on screen. */
    share: () => change(shareWhatIsShown),
    stop: () => change(() => requestShare(chatId, "DELETE")),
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

async function requestShare(chatId: string, method: "GET" | "DELETE"): Promise<Share | null> {
  return readShare(await fetchShare(chatId, method));
}

function fetchShare(chatId: string, method: "GET" | "POST" | "DELETE", body?: unknown): Promise<Response> {
  return fetch(`/api/chats/${encodeURIComponent(chatId)}/share`, {
    method,
    cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
}

async function readShare(response: Response): Promise<Share | null> {
  if (!response.ok) throw new Error(`Share request failed (${response.status})`);
  return ((await response.json()) as { share: Share | null }).share;
}
