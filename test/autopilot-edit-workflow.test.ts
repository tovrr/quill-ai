import { afterEach, describe, expect, it, vi } from "vitest";
import { editableFields, saveWorkflowEdit } from "@/lib/autopilot/edit-workflow";
import { NETWORK_ERROR_MESSAGE } from "@/lib/autopilot/status-change";
import { inEnglish } from "@/lib/i18n/translate";

const workflow = {
  id: "wf-1",
  name: "Digest",
  prompt: "Write a digest",
  cronExpression: "0 8 * * *",
  timezone: "Europe/Brussels",
  status: "active",
  mode: "active",
};
const save = () => saveWorkflowEdit(workflow, { ...editableFields(workflow), name: "Weekly digest" }, inEnglish);
const answer = (res: () => Promise<Response>) => {
  const fetch = vi.fn(res);
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

afterEach(() => vi.unstubAllGlobals());

describe("editing a workflow from the page", () => {
  it("sends the four fields only, so the status and the approval stay as they are", async () => {
    const saved = { ...workflow, name: "Weekly digest" };
    const fetch = answer(async () => Response.json({ workflow: saved }));
    expect(await save()).toEqual({ workflow: saved });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/autopilot/workflows/wf-1");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({
      name: "Weekly digest",
      prompt: "Write a digest",
      cronExpression: "0 8 * * *",
      timezone: "Europe/Brussels",
    });
  });

  it("shows why it was not saved", async () => {
    answer(async () => Response.json({ error: "Invalid cron expression" }, { status: 400 }));
    expect(await save()).toEqual({ error: "Invalid payload" });
    answer(async () => Response.json({ error: "Workflow not found" }, { status: 404 }));
    expect(await save()).toEqual({ error: "Workflow not found" });
    answer(async () => new Response("oops", { status: 500 }));
    expect(await save()).toEqual({ error: 'Could not update "Digest". Please try again.' });
    answer(async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await save()).toEqual({ error: NETWORK_ERROR_MESSAGE });
  });
});
