import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestRunNow } from "@/lib/autopilot/run-request";
import { NETWORK_ERROR_MESSAGE } from "@/lib/autopilot/status-change";
import { onSavedChat, type SavedChat } from "@/lib/chat/saved-chat-event";
import { inEnglish } from "@/lib/i18n/translate";

const run = { id: "run-1", status: "success" };
const send = () => requestRunNow({ id: "wf-1", name: "Digest" }, inEnglish);

/** Answers the run, then the saved chat the sidebar asks for. */
function answer(runResponse: () => Promise<Response>) {
  const fetch = vi.fn(async (url: string) =>
    url === "/api/autopilot/workflows/wf-1/run"
      ? runResponse()
      : Response.json({ chat: { id: "chat-1", title: "Autopilot: Digest" }, messages: [{ id: "m-1" }] }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("running a workflow from the page", () => {
  let shown: SavedChat[];
  let stopListening: () => void;

  beforeEach(() => {
    vi.stubGlobal("window", new EventTarget());
    shown = [];
    stopListening = onSavedChat((chat) => shown.push(chat));
  });
  afterEach(() => {
    stopListening();
    vi.unstubAllGlobals();
  });

  it("puts the chat of the result in the sidebar", async () => {
    answer(async () => Response.json({ run, chatId: "chat-1" }, { status: 201 }));
    expect(await send()).toEqual({ run, savedInChat: true });
    await vi.waitFor(() => expect(shown).toEqual([{ id: "chat-1", title: "Autopilot: Digest" }]));
  });

  it("asks for no chat after a dry run, which saves none", async () => {
    const fetch = answer(async () => Response.json({ run, chatId: null }, { status: 201 }));
    expect(await send()).toEqual({ run, savedInChat: false });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(shown).toEqual([]);
  });

  it("shows why it did not run", async () => {
    answer(async () => Response.json({ error: "Workflow is paused" }, { status: 409 }));
    expect(await send()).toEqual({ error: "Workflow is paused" });
    answer(async () => Response.json({}, { status: 201 }));
    expect(await send()).toEqual({ error: 'Could not run "Digest".' });
    answer(async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await send()).toEqual({ error: NETWORK_ERROR_MESSAGE });
  });
});
