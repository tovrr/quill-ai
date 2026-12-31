import { afterEach, describe, expect, it, vi } from "vitest";
import { isGithubPublishingOn } from "@/lib/export/github-publishing";

const answer = (response: () => Response | Promise<never>) => vi.stubGlobal("fetch", vi.fn(async () => response()));

describe("isGithubPublishingOn", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("follows the site's setting, connected or not", async () => {
    answer(() => Response.json({ configured: true, connected: false }));
    expect(await isGithubPublishingOn()).toBe(true);
    answer(() => Response.json({ configured: false, connected: false }));
    expect(await isGithubPublishingOn()).toBe(false);
  });

  it("is off when it cannot be known", async () => {
    answer(() => Response.json({ configured: true }, { status: 401 }));
    expect(await isGithubPublishingOn()).toBe(false);
    answer(() => new Response("not json"));
    expect(await isGithubPublishingOn()).toBe(false);
    answer(() => Promise.reject(new Error("offline")));
    expect(await isGithubPublishingOn()).toBe(false);
  });
});
